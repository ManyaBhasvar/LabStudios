-- Dynamic AI Agent Studio — Checkpoint 05 Execution Lease & Atomic Advance RPCs
-- Provides atomic lease acquisition, stale-lease verification, and transactional
-- persistence of run steps, evidence, run events, checkpoints, and run counters.

CREATE OR REPLACE FUNCTION public.acquire_run_lease(
  p_run_id uuid,
  p_owner_id uuid,
  p_lease_token uuid,
  p_lease_ttl_seconds integer DEFAULT 60
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_existing public.runs%ROWTYPE;
  v_updated public.runs%ROWTYPE;
BEGIN
  IF p_lease_ttl_seconds IS NULL OR p_lease_ttl_seconds < 5 OR p_lease_ttl_seconds > 300 THEN
    RAISE EXCEPTION 'Invalid lease TTL seconds' USING ERRCODE = '22023';
  END IF;

  UPDATE public.runs
  SET
    execution_lease_token = p_lease_token,
    execution_lease_expires_at = now() + make_interval(secs => p_lease_ttl_seconds),
    started_at = COALESCE(started_at, now())
  WHERE id = p_run_id
    AND owner_id = p_owner_id
    AND status IN ('pending', 'running', 'paused', 'awaiting_input')
    AND (
      execution_lease_token IS NULL
      OR execution_lease_expires_at IS NULL
      OR execution_lease_expires_at <= now()
    )
  RETURNING * INTO v_updated;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'acquired', true,
      'conflict_reason', NULL,
      'run', to_jsonb(v_updated)
    );
  END IF;

  SELECT * INTO v_existing
  FROM public.runs
  WHERE id = p_run_id AND owner_id = p_owner_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'acquired', false,
      'conflict_reason', 'RUN_NOT_FOUND',
      'run', NULL
    );
  END IF;

  IF v_existing.status NOT IN ('pending', 'running', 'paused', 'awaiting_input') THEN
    RETURN jsonb_build_object(
      'acquired', false,
      'conflict_reason', 'RUN_NOT_ADVANCEABLE',
      'run', to_jsonb(v_existing)
    );
  END IF;

  RETURN jsonb_build_object(
    'acquired', false,
    'conflict_reason', 'LEASE_ACTIVE',
    'run', to_jsonb(v_existing)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.release_run_lease(
  p_run_id uuid,
  p_owner_id uuid,
  p_lease_token uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_released_id uuid;
BEGIN
  UPDATE public.runs
  SET
    execution_lease_token = NULL,
    execution_lease_expires_at = NULL
  WHERE id = p_run_id
    AND owner_id = p_owner_id
    AND execution_lease_token = p_lease_token
  RETURNING id INTO v_released_id;

  RETURN FOUND;
END;
$$;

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
  p_checkpoint jsonb DEFAULT NULL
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
      COALESCE(p_checkpoint->'harness_config', v_run.harness_config),
      COALESCE(p_checkpoint->'task_state', '{}'::jsonb)
    );
  END IF;

  UPDATE public.runs
  SET
    status = p_next_status,
    current_stage = p_next_stage,
    usage_counters = COALESCE(p_usage_counters, usage_counters),
    total_steps = COALESCE(p_total_steps, total_steps),
    total_tokens = COALESCE(p_total_tokens, total_tokens),
    total_tool_calls = COALESCE(p_total_tool_calls, total_tool_calls),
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

CREATE OR REPLACE FUNCTION public.request_run_cancellation(
  p_run_id uuid,
  p_owner_id uuid,
  p_target_status text DEFAULT 'stopped'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_run public.runs%ROWTYPE;
  v_updated public.runs%ROWTYPE;
  v_next_event_seq integer;
  v_has_active_lease boolean;
BEGIN
  IF p_target_status NOT IN ('stopped', 'paused') THEN
    RAISE EXCEPTION 'Invalid cancellation target status' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_run
  FROM public.runs
  WHERE id = p_run_id AND owner_id = p_owner_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Run not found for owner' USING ERRCODE = 'P0002';
  END IF;

  IF v_run.status IN ('completed', 'partially_completed', 'stopped', 'failed') THEN
    RETURN to_jsonb(v_run);
  END IF;

  v_has_active_lease := (
    v_run.execution_lease_token IS NOT NULL
    AND v_run.execution_lease_expires_at IS NOT NULL
    AND v_run.execution_lease_expires_at > now()
  );

  SELECT COALESCE(MAX(event_sequence), 0) INTO v_next_event_seq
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
    v_next_event_seq + 1,
    CASE WHEN v_has_active_lease THEN 'cancellation_requested'
         WHEN p_target_status = 'paused' THEN 'run_paused'
         ELSE 'run_stopped' END,
    CASE WHEN v_has_active_lease THEN 'Cancellation requested for active execution'
         WHEN p_target_status = 'paused' THEN 'Run paused by user request'
         ELSE 'Run stopped by user request' END,
    jsonb_build_object('target_status', p_target_status, 'active_lease', v_has_active_lease)
  );

  UPDATE public.runs
  SET
    cancellation_requested = true,
    status = CASE WHEN v_has_active_lease THEN status ELSE p_target_status END,
    completed_at = CASE
      WHEN NOT v_has_active_lease AND p_target_status = 'stopped' THEN COALESCE(completed_at, now())
      ELSE completed_at
    END
  WHERE id = p_run_id AND owner_id = p_owner_id
  RETURNING * INTO v_updated;

  RETURN to_jsonb(v_updated);
END;
$$;

REVOKE ALL ON FUNCTION
  public.acquire_run_lease(uuid, uuid, uuid, integer),
  public.release_run_lease(uuid, uuid, uuid),
  public.commit_run_advance(uuid, uuid, uuid, text, text, jsonb, integer, integer, integer, jsonb, boolean, jsonb, jsonb, jsonb, jsonb),
  public.request_run_cancellation(uuid, uuid, text)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
  public.acquire_run_lease(uuid, uuid, uuid, integer),
  public.release_run_lease(uuid, uuid, uuid),
  public.commit_run_advance(uuid, uuid, uuid, text, text, jsonb, integer, integer, integer, jsonb, boolean, jsonb, jsonb, jsonb, jsonb),
  public.request_run_cancellation(uuid, uuid, text)
TO service_role;
