-- Dynamic AI Agent Studio — Checkpoint 08 Verification Persistence & Human Approval Lifecycle
-- Extends evidence verification statuses, adds run verification report storage,
-- adds binding/execution tracking fields on approvals, expands operation_journal
-- for approval_execution, and creates atomic approval RPCs restricted to service_role.

-- 1. Extend evidence.verification_status CHECK constraint safely
DO $$
DECLARE
  v_conname text;
BEGIN
  SELECT c.conname INTO v_conname
  FROM pg_constraint c
  JOIN pg_class t ON t.oid = c.conrelid
  JOIN pg_namespace n ON n.oid = t.relnamespace
  WHERE n.nspname = 'public'
    AND t.relname = 'evidence'
    AND c.contype = 'c'
    AND pg_get_constraintdef(c.oid) LIKE '%verification_status%';

  IF v_conname IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.evidence DROP CONSTRAINT %I', v_conname);
  END IF;
END;
$$;

ALTER TABLE public.evidence
  ADD CONSTRAINT evidence_verification_status_check CHECK (
    verification_status IN (
      'unverified',
      'verified',
      'partially_verified',
      'contradicted',
      'unknown',
      'requires_review',
      'stale',
      'failed'
    )
  );

-- 2. Extend operation_journal.operation_type CHECK constraint for approval_execution
DO $$
DECLARE
  v_conname text;
BEGIN
  SELECT c.conname INTO v_conname
  FROM pg_constraint c
  JOIN pg_class t ON t.oid = c.conrelid
  JOIN pg_namespace n ON n.oid = t.relnamespace
  WHERE n.nspname = 'public'
    AND t.relname = 'operation_journal'
    AND c.contype = 'c'
    AND pg_get_constraintdef(c.oid) LIKE '%operation_type%';

  IF v_conname IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.operation_journal DROP CONSTRAINT %I', v_conname);
  END IF;
END;
$$;

ALTER TABLE public.operation_journal
  ADD CONSTRAINT operation_journal_operation_type_check CHECK (
    operation_type IN (
      'planning',
      'model_decision',
      'tool_execution',
      'replanning',
      'approval_execution'
    )
  );

-- 3. Add structured verification_report snapshot to runs
ALTER TABLE public.runs
  ADD COLUMN IF NOT EXISTS verification_report jsonb NULL;

-- 4. Extend approvals table with execution binding & audit columns
ALTER TABLE public.approvals
  ADD COLUMN IF NOT EXISTS operation_id uuid NULL REFERENCES public.operation_journal (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS decision_reason text NULL,
  ADD COLUMN IF NOT EXISTS execution_status text NOT NULL DEFAULT 'not_started',
  ADD COLUMN IF NOT EXISTS execution_error jsonb NULL;

DO $$
DECLARE
  v_conname text;
BEGIN
  SELECT c.conname INTO v_conname
  FROM pg_constraint c
  JOIN pg_class t ON t.oid = c.conrelid
  JOIN pg_namespace n ON n.oid = t.relnamespace
  WHERE n.nspname = 'public'
    AND t.relname = 'approvals'
    AND c.contype = 'c'
    AND pg_get_constraintdef(c.oid) LIKE '%execution_status%';

  IF v_conname IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.approvals DROP CONSTRAINT %I', v_conname);
  END IF;
END;
$$;

ALTER TABLE public.approvals
  ADD CONSTRAINT approvals_execution_status_check CHECK (
    execution_status IN ('not_started', 'started', 'succeeded', 'failed', 'outcome_unknown')
  );

CREATE INDEX IF NOT EXISTS idx_approvals_run_action_hash
  ON public.approvals (run_id, action_hash, status);

-- 5. Extend commit_run_advance to accept optional p_verification_report
DROP FUNCTION IF EXISTS public.commit_run_advance(
  uuid, uuid, uuid, text, text, jsonb, integer, integer, integer, jsonb, boolean, jsonb, jsonb, jsonb, jsonb, jsonb, integer
);

CREATE OR REPLACE FUNCTION public.commit_run_advance(
  p_run_id uuid,
  p_owner_id uuid,
  p_lease_token uuid,
  p_next_status text,
  p_next_stage text,
  p_usage_counters jsonb DEFAULT NULL,
  p_total_steps integer DEFAULT NULL,
  p_total_tokens integer DEFAULT NULL,
  p_total_tool_calls integer DEFAULT NULL,
  p_error_info jsonb DEFAULT NULL,
  p_mark_completed boolean DEFAULT false,
  p_step jsonb DEFAULT NULL,
  p_evidence jsonb DEFAULT '[]'::jsonb,
  p_events jsonb DEFAULT '[]'::jsonb,
  p_checkpoint jsonb DEFAULT NULL,
  p_harness_config jsonb DEFAULT NULL,
  p_harness_config_version integer DEFAULT NULL,
  p_verification_report jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_run public.runs%ROWTYPE;
  v_step_id uuid := NULL;
  v_next_step_seq integer;
  v_next_event_seq integer;
  v_next_checkpoint_seq integer;
  v_ev jsonb;
  v_evt jsonb;
  v_updated public.runs%ROWTYPE;
BEGIN
  SELECT * INTO v_run
  FROM public.runs
  WHERE id = p_run_id AND owner_id = p_owner_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Run not found for owner' USING ERRCODE = 'P0002';
  END IF;

  IF v_run.execution_lease_token IS DISTINCT FROM p_lease_token
     OR v_run.execution_lease_expires_at IS NULL
     OR v_run.execution_lease_expires_at <= now() THEN
    RAISE EXCEPTION 'STALE_OR_INVALID_LEASE' USING ERRCODE = '23514';
  END IF;

  IF p_step IS NOT NULL THEN
    SELECT COALESCE(MAX(step_sequence), 0) + 1 INTO v_next_step_seq
    FROM public.run_steps
    WHERE run_id = p_run_id;

    INSERT INTO public.run_steps (
      run_id,
      step_sequence,
      action_name,
      action_fingerprint,
      status,
      input_payload,
      output_payload,
      failure_info,
      started_at,
      completed_at
    ) VALUES (
      p_run_id,
      COALESCE((p_step->>'step_sequence')::integer, v_next_step_seq),
      p_step->>'action_name',
      COALESCE(p_step->>'action_fingerprint', ''),
      COALESCE(p_step->>'status', 'completed'),
      COALESCE(p_step->'input_payload', '{}'::jsonb),
      p_step->'output_payload',
      p_step->'failure_info',
      COALESCE((p_step->>'started_at')::timestamptz, now()),
      COALESCE((p_step->>'completed_at')::timestamptz, now())
    )
    RETURNING id INTO v_step_id;
  END IF;

  IF p_evidence IS NOT NULL AND jsonb_array_length(p_evidence) > 0 THEN
    FOR v_ev IN SELECT * FROM jsonb_array_elements(p_evidence) LOOP
      INSERT INTO public.evidence (
        run_id,
        step_id,
        source_url,
        excerpt,
        source_reference,
        verification_method,
        verification_status,
        retrieved_at,
        metadata
      ) VALUES (
        p_run_id,
        COALESCE((v_ev->>'step_id')::uuid, v_step_id),
        v_ev->>'source_url',
        COALESCE(v_ev->>'excerpt', ''),
        COALESCE(v_ev->'source_reference', '{}'::jsonb),
        COALESCE(v_ev->>'verification_method', 'other'),
        COALESCE(v_ev->>'verification_status', 'unverified'),
        COALESCE((v_ev->>'retrieved_at')::timestamptz, now()),
        COALESCE(v_ev->'metadata', '{}'::jsonb)
      );
    END LOOP;
  END IF;

  IF p_events IS NOT NULL AND jsonb_array_length(p_events) > 0 THEN
    SELECT COALESCE(MAX(event_sequence), 0) INTO v_next_event_seq
    FROM public.run_events
    WHERE run_id = p_run_id;

    FOR v_evt IN SELECT * FROM jsonb_array_elements(p_events) LOOP
      v_next_event_seq := v_next_event_seq + 1;
      INSERT INTO public.run_events (
        run_id,
        event_sequence,
        event_type,
        message,
        metadata
      ) VALUES (
        p_run_id,
        v_next_event_seq,
        v_evt->>'event_type',
        COALESCE(v_evt->>'message', ''),
        COALESCE(v_evt->'metadata', '{}'::jsonb)
      );
    END LOOP;
  END IF;

  IF p_checkpoint IS NOT NULL THEN
    SELECT COALESCE(MAX(checkpoint_sequence), 0) + 1 INTO v_next_checkpoint_seq
    FROM public.checkpoints
    WHERE run_id = p_run_id;

    INSERT INTO public.checkpoints (
      run_id,
      checkpoint_sequence,
      completed_step_index,
      execution_state,
      harness_config,
      task_state
    ) VALUES (
      p_run_id,
      v_next_checkpoint_seq,
      COALESCE((p_checkpoint->>'completed_step_index')::integer, 0),
      p_next_status,
      COALESCE(p_checkpoint->'harness_config', p_harness_config, v_run.harness_config),
      COALESCE(p_checkpoint->'task_state', '{}'::jsonb)
    );
  END IF;

  UPDATE public.runs
  SET
    status = p_next_status,
    current_stage = p_next_stage,
    harness_config = COALESCE(p_harness_config, harness_config),
    harness_config_version = COALESCE(p_harness_config_version, harness_config_version),
    usage_counters = COALESCE(p_usage_counters, usage_counters),
    total_steps = COALESCE(p_total_steps, total_steps),
    total_tokens = COALESCE(p_total_tokens, total_tokens),
    total_tool_calls = COALESCE(p_total_tool_calls, total_tool_calls),
    verification_report = COALESCE(p_verification_report, verification_report),
    error_info = CASE
      WHEN p_error_info IS NOT NULL THEN p_error_info
      WHEN p_next_status IN ('running', 'completed', 'paused', 'awaiting_input') THEN NULL
      ELSE error_info
    END,
    completed_at = CASE
      WHEN p_mark_completed THEN COALESCE(completed_at, now())
      ELSE completed_at
    END,
    execution_lease_token = NULL,
    execution_lease_expires_at = NULL
  WHERE id = p_run_id AND owner_id = p_owner_id
  RETURNING * INTO v_updated;

  RETURN jsonb_build_object(
    'run', to_jsonb(v_updated),
    'step_id', v_step_id
  );
END;
$$;

-- 6. Atomic approval creation/deduplication RPC
CREATE OR REPLACE FUNCTION public.create_or_get_pending_approval(
  p_run_id uuid,
  p_owner_id uuid,
  p_protected_action text,
  p_target_resource text,
  p_action_payload jsonb,
  p_action_hash text,
  p_idempotency_key text,
  p_ttl_seconds integer DEFAULT 900
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_run public.runs%ROWTYPE;
  v_existing public.approvals%ROWTYPE;
  v_created public.approvals%ROWTYPE;
  v_next_event_seq integer;
BEGIN
  SELECT * INTO v_run
  FROM public.runs
  WHERE id = p_run_id AND owner_id = p_owner_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Run not found for owner' USING ERRCODE = 'P0002';
  END IF;

  -- Mark any overdue pending approvals for this run as expired first
  UPDATE public.approvals
  SET status = 'expired'
  WHERE run_id = p_run_id
    AND owner_id = p_owner_id
    AND status = 'pending'
    AND expires_at <= now();

  -- Reuse active pending approval for exact same action_hash or idempotency_key
  SELECT * INTO v_existing
  FROM public.approvals
  WHERE run_id = p_run_id
    AND owner_id = p_owner_id
    AND (
      idempotency_key = p_idempotency_key
      OR (action_hash = p_action_hash AND status = 'pending')
    )
  ORDER BY created_at DESC
  LIMIT 1;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'created', false,
      'approval', to_jsonb(v_existing)
    );
  END IF;

  INSERT INTO public.approvals (
    owner_id,
    run_id,
    protected_action,
    target_resource,
    action_payload,
    action_hash,
    status,
    expires_at,
    idempotency_key
  ) VALUES (
    p_owner_id,
    p_run_id,
    p_protected_action,
    p_target_resource,
    COALESCE(p_action_payload, '{}'::jsonb),
    p_action_hash,
    'pending',
    now() + make_interval(secs => GREATEST(60, LEAST(COALESCE(p_ttl_seconds, 900), 86400))),
    p_idempotency_key
  )
  RETURNING * INTO v_created;

  SELECT COALESCE(MAX(event_sequence), 0) + 1 INTO v_next_event_seq
  FROM public.run_events
  WHERE run_id = p_run_id;

  INSERT INTO public.run_events (
    run_id,
    event_sequence,
    event_type,
    message,
    metadata
  ) VALUES (
    p_run_id,
    v_next_event_seq,
    'approval_requested',
    format('Human approval requested for %s on target %s.', p_protected_action, p_target_resource),
    jsonb_build_object(
      'approvalId', v_created.id,
      'protectedAction', p_protected_action,
      'targetResource', p_target_resource,
      'actionHash', p_action_hash,
      'expiresAt', v_created.expires_at
    )
  );

  RETURN jsonb_build_object(
    'created', true,
    'approval', to_jsonb(v_created)
  );
END;
$$;

-- 7. Atomic human decision (approve or reject) RPC
CREATE OR REPLACE FUNCTION public.decide_approval_atomic(
  p_approval_id uuid,
  p_owner_id uuid,
  p_decision text,
  p_expected_action_hash text,
  p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_app public.approvals%ROWTYPE;
  v_updated public.approvals%ROWTYPE;
  v_next_event_seq integer;
BEGIN
  IF p_decision NOT IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'INVALID_APPROVAL_DECISION' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_app
  FROM public.approvals
  WHERE id = p_approval_id AND owner_id = p_owner_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'APPROVAL_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF v_app.action_hash IS DISTINCT FROM p_expected_action_hash THEN
    RAISE EXCEPTION 'ACTION_HASH_MISMATCH' USING ERRCODE = '23514';
  END IF;

  IF v_app.status = 'pending' AND v_app.expires_at <= now() THEN
    UPDATE public.approvals
    SET status = 'expired'
    WHERE id = v_app.id
    RETURNING * INTO v_updated;

    SELECT COALESCE(MAX(event_sequence), 0) + 1 INTO v_next_event_seq
    FROM public.run_events
    WHERE run_id = v_app.run_id;

    INSERT INTO public.run_events (run_id, event_sequence, event_type, message, metadata)
    VALUES (
      v_app.run_id,
      v_next_event_seq,
      'approval_expired',
      format('Approval %s expired before user decision.', v_app.id),
      jsonb_build_object('approvalId', v_app.id, 'targetResource', v_app.target_resource)
    );

    RAISE EXCEPTION 'APPROVAL_EXPIRED' USING ERRCODE = '23514';
  END IF;

  IF v_app.status <> 'pending' THEN
    RAISE EXCEPTION 'APPROVAL_NOT_PENDING:%', v_app.status USING ERRCODE = '23514';
  END IF;

  UPDATE public.approvals
  SET
    status = p_decision,
    decided_at = now(),
    decision_reason = NULLIF(trim(COALESCE(p_reason, '')), '')
  WHERE id = v_app.id
  RETURNING * INTO v_updated;

  SELECT COALESCE(MAX(event_sequence), 0) + 1 INTO v_next_event_seq
  FROM public.run_events
  WHERE run_id = v_app.run_id;

  INSERT INTO public.run_events (run_id, event_sequence, event_type, message, metadata)
  VALUES (
    v_app.run_id,
    v_next_event_seq,
    CASE WHEN p_decision = 'approved' THEN 'approval_granted' ELSE 'approval_rejected' END,
    CASE
      WHEN p_decision = 'approved' THEN format('Explicit human approval granted for %s on %s.', v_app.protected_action, v_app.target_resource)
      ELSE format('Human approval rejected for %s on %s.', v_app.protected_action, v_app.target_resource)
    END,
    jsonb_build_object(
      'approvalId', v_app.id,
      'protectedAction', v_app.protected_action,
      'targetResource', v_app.target_resource,
      'actionHash', v_app.action_hash,
      'reason', p_reason
    )
  );

  RETURN to_jsonb(v_updated);
END;
$$;

-- 8. Atomic approved action claim & pre-dispatch operation journal insertion
CREATE OR REPLACE FUNCTION public.claim_approved_action_atomic(
  p_approval_id uuid,
  p_owner_id uuid,
  p_expected_action_hash text,
  p_expected_target text,
  p_operation_key text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_app public.approvals%ROWTYPE;
  v_updated public.approvals%ROWTYPE;
  v_op public.operation_journal%ROWTYPE;
  v_next_step_seq integer;
  v_next_event_seq integer;
BEGIN
  SELECT * INTO v_app
  FROM public.approvals
  WHERE id = p_approval_id AND owner_id = p_owner_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'APPROVAL_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF v_app.status = 'consumed' OR v_app.consumed_at IS NOT NULL THEN
    RAISE EXCEPTION 'APPROVAL_ALREADY_CONSUMED' USING ERRCODE = '23514';
  END IF;

  IF v_app.execution_status IN ('started', 'succeeded', 'outcome_unknown') THEN
    RAISE EXCEPTION 'APPROVAL_EXECUTION_CONFLICT:%', v_app.execution_status USING ERRCODE = '23514';
  END IF;

  IF v_app.status <> 'approved' THEN
    RAISE EXCEPTION 'APPROVAL_NOT_APPROVED:%', v_app.status USING ERRCODE = '23514';
  END IF;

  IF v_app.expires_at <= now() THEN
    UPDATE public.approvals SET status = 'expired' WHERE id = v_app.id;
    RAISE EXCEPTION 'APPROVAL_EXPIRED' USING ERRCODE = '23514';
  END IF;

  IF v_app.action_hash IS DISTINCT FROM p_expected_action_hash
     OR v_app.target_resource IS DISTINCT FROM p_expected_target THEN
    RAISE EXCEPTION 'ACTION_BINDING_MISMATCH' USING ERRCODE = '23514';
  END IF;

  SELECT COALESCE(MAX(step_sequence), 0) + 1 INTO v_next_step_seq
  FROM public.run_steps
  WHERE run_id = v_app.run_id;

  INSERT INTO public.operation_journal (
    owner_id,
    run_id,
    step_sequence,
    operation_key,
    operation_type,
    tool_name,
    action_fingerprint,
    idempotency_key,
    status,
    artifact_id,
    metadata,
    started_at
  ) VALUES (
    p_owner_id,
    v_app.run_id,
    v_next_step_seq,
    p_operation_key,
    'approval_execution',
    v_app.protected_action,
    v_app.action_hash,
    v_app.idempotency_key,
    'started',
    CASE WHEN v_app.target_resource ~* '^[0-9a-f-]{36}$' THEN v_app.target_resource::uuid ELSE NULL END,
    jsonb_build_object(
      'approvalId', v_app.id,
      'destructive', true,
      'targetResource', v_app.target_resource
    ),
    now()
  )
  RETURNING * INTO v_op;

  UPDATE public.approvals
  SET
    status = 'consumed',
    consumed_at = now(),
    execution_status = 'started',
    operation_id = v_op.id
  WHERE id = v_app.id
  RETURNING * INTO v_updated;

  SELECT COALESCE(MAX(event_sequence), 0) + 1 INTO v_next_event_seq
  FROM public.run_events
  WHERE run_id = v_app.run_id;

  INSERT INTO public.run_events (run_id, event_sequence, event_type, message, metadata)
  VALUES (
    v_app.run_id,
    v_next_event_seq,
    'protected_action_started',
    format('Started explicitly approved protected action %s on %s.', v_app.protected_action, v_app.target_resource),
    jsonb_build_object(
      'approvalId', v_app.id,
      'operationId', v_op.id,
      'protectedAction', v_app.protected_action,
      'targetResource', v_app.target_resource
    )
  );

  RETURN jsonb_build_object(
    'approval', to_jsonb(v_updated),
    'operation', to_jsonb(v_op)
  );
END;
$$;

-- 9. Finalize approved protected action outcome and update artifact status if deleted
CREATE OR REPLACE FUNCTION public.finalize_approved_action(
  p_approval_id uuid,
  p_owner_id uuid,
  p_operation_id uuid,
  p_exec_status text,
  p_artifact_deleted boolean DEFAULT false,
  p_artifact_id uuid DEFAULT NULL,
  p_error jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_app public.approvals%ROWTYPE;
  v_updated public.approvals%ROWTYPE;
  v_next_event_seq integer;
BEGIN
  IF p_exec_status NOT IN ('succeeded', 'failed', 'outcome_unknown') THEN
    RAISE EXCEPTION 'INVALID_EXEC_STATUS' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_app
  FROM public.approvals
  WHERE id = p_approval_id AND owner_id = p_owner_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'APPROVAL_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF p_artifact_deleted AND p_artifact_id IS NOT NULL THEN
    UPDATE public.artifacts
    SET status = 'deleted'
    WHERE id = p_artifact_id AND owner_id = p_owner_id;
  END IF;

  UPDATE public.operation_journal
  SET
    status = p_exec_status,
    failure_info = p_error,
    completed_at = CASE WHEN p_exec_status IN ('succeeded', 'failed') THEN now() ELSE completed_at END,
    updated_at = now()
  WHERE id = p_operation_id AND owner_id = p_owner_id;

  UPDATE public.approvals
  SET
    execution_status = p_exec_status,
    execution_error = p_error
  WHERE id = p_approval_id AND owner_id = p_owner_id
  RETURNING * INTO v_updated;

  SELECT COALESCE(MAX(event_sequence), 0) + 1 INTO v_next_event_seq
  FROM public.run_events
  WHERE run_id = v_app.run_id;

  INSERT INTO public.run_events (run_id, event_sequence, event_type, message, metadata)
  VALUES (
    v_app.run_id,
    v_next_event_seq,
    CASE WHEN p_exec_status = 'succeeded' THEN 'protected_action_completed' ELSE 'protected_action_failed' END,
    CASE
      WHEN p_exec_status = 'succeeded' THEN format('Completed approved action %s on %s.', v_app.protected_action, v_app.target_resource)
      ELSE format('Protected action %s on %s ended with status %s.', v_app.protected_action, v_app.target_resource, p_exec_status)
    END,
    jsonb_build_object(
      'approvalId', v_app.id,
      'operationId', p_operation_id,
      'executionStatus', p_exec_status,
      'artifactDeleted', p_artifact_deleted,
      'error', p_error
    )
  );

  RETURN to_jsonb(v_updated);
END;
$$;

REVOKE ALL ON FUNCTION
  public.commit_run_advance(uuid, uuid, uuid, text, text, jsonb, integer, integer, integer, jsonb, boolean, jsonb, jsonb, jsonb, jsonb, jsonb, integer, jsonb),
  public.create_or_get_pending_approval(uuid, uuid, text, text, jsonb, text, text, integer),
  public.decide_approval_atomic(uuid, uuid, text, text, text),
  public.claim_approved_action_atomic(uuid, uuid, text, text, text),
  public.finalize_approved_action(uuid, uuid, uuid, text, boolean, uuid, jsonb)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
  public.commit_run_advance(uuid, uuid, uuid, text, text, jsonb, integer, integer, integer, jsonb, boolean, jsonb, jsonb, jsonb, jsonb, jsonb, integer, jsonb),
  public.create_or_get_pending_approval(uuid, uuid, text, text, jsonb, text, text, integer),
  public.decide_approval_atomic(uuid, uuid, text, text, text),
  public.claim_approved_action_atomic(uuid, uuid, text, text, text),
  public.finalize_approved_action(uuid, uuid, uuid, text, boolean, uuid, jsonb)
TO service_role;
