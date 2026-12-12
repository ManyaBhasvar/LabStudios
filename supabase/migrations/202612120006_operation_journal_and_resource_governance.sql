-- Dynamic AI Agent Studio — Checkpoint 07 Persistent Operation Journal, Resource Windows, & Lease Recovery RPCs
-- Adds persistent pre-dispatch operation journaling, atomic run/session/global resource reservations,
-- expired lease recovery signaling, and atomic journal reconciliation.

-- 1. Operation Journal Table
CREATE TABLE IF NOT EXISTS public.operation_journal (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL,
  run_id uuid NOT NULL,
  step_sequence integer NOT NULL CHECK (step_sequence >= 1),
  operation_key text NOT NULL CHECK (char_length(trim(operation_key)) > 0),
  operation_type text NOT NULL CHECK (
    operation_type IN ('planning', 'model_decision', 'tool_execution', 'replanning')
  ),
  tool_name text NULL,
  action_fingerprint text NOT NULL DEFAULT '',
  idempotency_key text NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'started', 'succeeded', 'failed', 'outcome_unknown')
  ),
  reserved_model_attempts integer NOT NULL DEFAULT 0 CHECK (reserved_model_attempts >= 0),
  reserved_tool_attempts integer NOT NULL DEFAULT 0 CHECK (reserved_tool_attempts >= 0),
  reserved_searches integer NOT NULL DEFAULT 0 CHECK (reserved_searches >= 0),
  reserved_webpage_reads integer NOT NULL DEFAULT 0 CHECK (reserved_webpage_reads >= 0),
  artifact_id uuid NULL REFERENCES public.artifacts (id) ON DELETE SET NULL,
  evidence_count integer NOT NULL DEFAULT 0 CHECK (evidence_count >= 0),
  failure_info jsonb NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  started_at timestamptz NULL,
  completed_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT operation_journal_run_key_unique UNIQUE (run_id, operation_key),
  CONSTRAINT operation_journal_run_owner_fk
    FOREIGN KEY (run_id, owner_id)
    REFERENCES public.runs (id, owner_id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_operation_journal_run_created
  ON public.operation_journal (run_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_operation_journal_run_status
  ON public.operation_journal (run_id, status);

DROP TRIGGER IF EXISTS trg_operation_journal_set_updated_at ON public.operation_journal;
CREATE TRIGGER trg_operation_journal_set_updated_at
  BEFORE UPDATE ON public.operation_journal
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.operation_journal ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.operation_journal FROM PUBLIC, anon, authenticated;

-- 2. Persistent Session & Global Usage Windows Table
CREATE TABLE IF NOT EXISTS public.resource_usage_windows (
  scope_type text NOT NULL CHECK (scope_type IN ('owner_session', 'global')),
  scope_key text NOT NULL CHECK (char_length(trim(scope_key)) > 0),
  window_start timestamptz NOT NULL,
  model_attempts integer NOT NULL DEFAULT 0 CHECK (model_attempts >= 0),
  search_requests integer NOT NULL DEFAULT 0 CHECK (search_requests >= 0),
  webpage_reads integer NOT NULL DEFAULT 0 CHECK (webpage_reads >= 0),
  total_external_calls integer NOT NULL DEFAULT 0 CHECK (total_external_calls >= 0),
  total_tokens bigint NOT NULL DEFAULT 0 CHECK (total_tokens >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope_type, scope_key, window_start)
);

CREATE INDEX IF NOT EXISTS idx_resource_usage_windows_lookup
  ON public.resource_usage_windows (scope_type, scope_key, window_start DESC);

DROP TRIGGER IF EXISTS trg_resource_usage_windows_set_updated_at ON public.resource_usage_windows;
CREATE TRIGGER trg_resource_usage_windows_set_updated_at
  BEFORE UPDATE ON public.resource_usage_windows
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.resource_usage_windows ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.resource_usage_windows FROM PUBLIC, anon, authenticated;

-- 3. Extend acquire_run_lease to report when an expired lease was recovered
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
  v_recovered_expired boolean := false;
BEGIN
  IF p_lease_ttl_seconds IS NULL OR p_lease_ttl_seconds < 5 OR p_lease_ttl_seconds > 300 THEN
    RAISE EXCEPTION 'Invalid lease TTL seconds' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_existing
  FROM public.runs
  WHERE id = p_run_id AND owner_id = p_owner_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'acquired', false,
      'conflict_reason', 'RUN_NOT_FOUND',
      'recovered_expired_lease', false,
      'run', NULL
    );
  END IF;

  IF v_existing.status NOT IN ('pending', 'running', 'paused', 'awaiting_input') THEN
    RETURN jsonb_build_object(
      'acquired', false,
      'conflict_reason', 'RUN_NOT_ADVANCEABLE',
      'recovered_expired_lease', false,
      'run', to_jsonb(v_existing)
    );
  END IF;

  IF v_existing.execution_lease_token IS NOT NULL
     AND v_existing.execution_lease_expires_at IS NOT NULL
     AND v_existing.execution_lease_expires_at > now() THEN
    RETURN jsonb_build_object(
      'acquired', false,
      'conflict_reason', 'LEASE_ACTIVE',
      'recovered_expired_lease', false,
      'run', to_jsonb(v_existing)
    );
  END IF;

  v_recovered_expired := (
    v_existing.execution_lease_token IS NOT NULL
    AND (
      v_existing.execution_lease_expires_at IS NULL
      OR v_existing.execution_lease_expires_at <= now()
    )
  );

  UPDATE public.runs
  SET
    execution_lease_token = p_lease_token,
    execution_lease_expires_at = now() + make_interval(secs => p_lease_ttl_seconds),
    started_at = COALESCE(started_at, now())
  WHERE id = p_run_id
    AND owner_id = p_owner_id
  RETURNING * INTO v_updated;

  RETURN jsonb_build_object(
    'acquired', true,
    'conflict_reason', NULL,
    'recovered_expired_lease', v_recovered_expired,
    'run', to_jsonb(v_updated)
  );
END;
$$;

-- 4. Atomic Resource Reservation & Pre-Dispatch Operation Journal RPC
CREATE OR REPLACE FUNCTION public.reserve_operation_resources(
  p_run_id uuid,
  p_owner_id uuid,
  p_lease_token uuid,
  p_step_sequence integer,
  p_operation_key text,
  p_operation_type text,
  p_tool_name text DEFAULT NULL,
  p_action_fingerprint text DEFAULT '',
  p_idempotency_key text DEFAULT NULL,
  p_metadata jsonb DEFAULT '{}'::jsonb,
  p_reserve_model_attempts integer DEFAULT 0,
  p_reserve_tool_attempts integer DEFAULT 0,
  p_reserve_searches integer DEFAULT 0,
  p_reserve_webpage_reads integer DEFAULT 0,
  p_session_model_limit integer DEFAULT 120,
  p_session_search_limit integer DEFAULT 40,
  p_session_webpage_limit integer DEFAULT 40,
  p_global_model_limit integer DEFAULT 60,
  p_global_search_limit integer DEFAULT 40,
  p_global_webpage_limit integer DEFAULT 40,
  p_enforce_windows boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_run public.runs%ROWTYPE;
  v_existing_op public.operation_journal%ROWTYPE;
  v_op public.operation_journal%ROWTYPE;
  v_window_start timestamptz := date_trunc('minute', now());
  v_session_row public.resource_usage_windows%ROWTYPE;
  v_global_row public.resource_usage_windows%ROWTYPE;
  v_ext_delta integer;
BEGIN
  IF p_reserve_model_attempts < 0
     OR p_reserve_tool_attempts < 0
     OR p_reserve_searches < 0
     OR p_reserve_webpage_reads < 0 THEN
    RAISE EXCEPTION 'Invalid negative reservation request' USING ERRCODE = '22023';
  END IF;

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

  -- Check if operation key already exists idempotently
  SELECT * INTO v_existing_op
  FROM public.operation_journal
  WHERE run_id = p_run_id AND operation_key = p_operation_key
  FOR UPDATE;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'reserved', true,
      'already_exists', true,
      'quota_scope', NULL,
      'reason', NULL,
      'operation', to_jsonb(v_existing_op)
    );
  END IF;

  v_ext_delta := p_reserve_model_attempts + p_reserve_tool_attempts;

  IF p_enforce_windows THEN
    -- Upsert & lock owner session window deterministically before global window to avoid lock inversion
    INSERT INTO public.resource_usage_windows (scope_type, scope_key, window_start)
    VALUES ('owner_session', p_owner_id::text, v_window_start)
    ON CONFLICT (scope_type, scope_key, window_start) DO NOTHING;

    SELECT * INTO v_session_row
    FROM public.resource_usage_windows
    WHERE scope_type = 'owner_session'
      AND scope_key = p_owner_id::text
      AND window_start = v_window_start
    FOR UPDATE;

    IF (v_session_row.model_attempts + p_reserve_model_attempts) > p_session_model_limit THEN
      RETURN jsonb_build_object(
        'reserved', false,
        'already_exists', false,
        'quota_scope', 'session_model',
        'reason', format('Session per-minute model request quota exceeded (%s/%s).', v_session_row.model_attempts, p_session_model_limit),
        'operation', NULL
      );
    END IF;

    IF (v_session_row.search_requests + p_reserve_searches) > p_session_search_limit THEN
      RETURN jsonb_build_object(
        'reserved', false,
        'already_exists', false,
        'quota_scope', 'session_search',
        'reason', format('Session per-minute search quota exceeded (%s/%s).', v_session_row.search_requests, p_session_search_limit),
        'operation', NULL
      );
    END IF;

    IF (v_session_row.webpage_reads + p_reserve_webpage_reads) > p_session_webpage_limit THEN
      RETURN jsonb_build_object(
        'reserved', false,
        'already_exists', false,
        'quota_scope', 'session_webpage',
        'reason', format('Session per-minute webpage read quota exceeded (%s/%s).', v_session_row.webpage_reads, p_session_webpage_limit),
        'operation', NULL
      );
    END IF;

    INSERT INTO public.resource_usage_windows (scope_type, scope_key, window_start)
    VALUES ('global', 'global', v_window_start)
    ON CONFLICT (scope_type, scope_key, window_start) DO NOTHING;

    SELECT * INTO v_global_row
    FROM public.resource_usage_windows
    WHERE scope_type = 'global'
      AND scope_key = 'global'
      AND window_start = v_window_start
    FOR UPDATE;

    IF (v_global_row.model_attempts + p_reserve_model_attempts) > p_global_model_limit THEN
      RETURN jsonb_build_object(
        'reserved', false,
        'already_exists', false,
        'quota_scope', 'global_model',
        'reason', format('Global model request capacity limit reached (%s/%s in current window).', v_global_row.model_attempts, p_global_model_limit),
        'operation', NULL
      );
    END IF;

    IF (v_global_row.search_requests + p_reserve_searches) > p_global_search_limit THEN
      RETURN jsonb_build_object(
        'reserved', false,
        'already_exists', false,
        'quota_scope', 'global_search',
        'reason', format('Global web search capacity limit reached (%s/%s in current window).', v_global_row.search_requests, p_global_search_limit),
        'operation', NULL
      );
    END IF;

    IF (v_global_row.webpage_reads + p_reserve_webpage_reads) > p_global_webpage_limit THEN
      RETURN jsonb_build_object(
        'reserved', false,
        'already_exists', false,
        'quota_scope', 'global_webpage',
        'reason', format('Global webpage extraction capacity limit reached (%s/%s in current window).', v_global_row.webpage_reads, p_global_webpage_limit),
        'operation', NULL
      );
    END IF;

    UPDATE public.resource_usage_windows
    SET
      model_attempts = model_attempts + p_reserve_model_attempts,
      search_requests = search_requests + p_reserve_searches,
      webpage_reads = webpage_reads + p_reserve_webpage_reads,
      total_external_calls = total_external_calls + v_ext_delta
    WHERE scope_type = 'owner_session'
      AND scope_key = p_owner_id::text
      AND window_start = v_window_start;

    UPDATE public.resource_usage_windows
    SET
      model_attempts = model_attempts + p_reserve_model_attempts,
      search_requests = search_requests + p_reserve_searches,
      webpage_reads = webpage_reads + p_reserve_webpage_reads,
      total_external_calls = total_external_calls + v_ext_delta
    WHERE scope_type = 'global'
      AND scope_key = 'global'
      AND window_start = v_window_start;
  END IF;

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
    reserved_model_attempts,
    reserved_tool_attempts,
    reserved_searches,
    reserved_webpage_reads,
    metadata,
    started_at
  ) VALUES (
    p_owner_id,
    p_run_id,
    p_step_sequence,
    p_operation_key,
    p_operation_type,
    p_tool_name,
    COALESCE(p_action_fingerprint, ''),
    p_idempotency_key,
    'started',
    p_reserve_model_attempts,
    p_reserve_tool_attempts,
    p_reserve_searches,
    p_reserve_webpage_reads,
    COALESCE(p_metadata, '{}'::jsonb),
    now()
  )
  RETURNING * INTO v_op;

  RETURN jsonb_build_object(
    'reserved', true,
    'already_exists', false,
    'quota_scope', NULL,
    'reason', NULL,
    'operation', to_jsonb(v_op)
  );
END;
$$;

-- 5. Atomic Operation Journal Reconciliation RPC
CREATE OR REPLACE FUNCTION public.reconcile_operation_journal(
  p_operation_id uuid,
  p_owner_id uuid,
  p_status text,
  p_artifact_id uuid DEFAULT NULL,
  p_evidence_count integer DEFAULT NULL,
  p_failure_info jsonb DEFAULT NULL,
  p_metadata jsonb DEFAULT NULL,
  p_tokens_delta bigint DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_existing public.operation_journal%ROWTYPE;
  v_updated public.operation_journal%ROWTYPE;
  v_window_start timestamptz := date_trunc('minute', now());
BEGIN
  IF p_status NOT IN ('pending', 'started', 'succeeded', 'failed', 'outcome_unknown') THEN
    RAISE EXCEPTION 'Invalid operation journal status' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_existing
  FROM public.operation_journal
  WHERE id = p_operation_id AND owner_id = p_owner_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Operation journal entry not found for owner' USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.operation_journal
  SET
    status = p_status,
    artifact_id = COALESCE(p_artifact_id, artifact_id),
    evidence_count = COALESCE(p_evidence_count, evidence_count),
    failure_info = COALESCE(p_failure_info, failure_info),
    metadata = CASE
      WHEN p_metadata IS NOT NULL THEN metadata || p_metadata
      ELSE metadata
    END,
    completed_at = CASE
      WHEN p_status IN ('succeeded', 'failed', 'outcome_unknown') THEN COALESCE(completed_at, now())
      ELSE completed_at
    END
  WHERE id = p_operation_id AND owner_id = p_owner_id
  RETURNING * INTO v_updated;

  IF p_tokens_delta > 0 THEN
    UPDATE public.resource_usage_windows
    SET total_tokens = total_tokens + p_tokens_delta
    WHERE (
      (scope_type = 'owner_session' AND scope_key = p_owner_id::text)
      OR (scope_type = 'global' AND scope_key = 'global')
    )
    AND window_start = v_window_start;
  END IF;

  RETURN to_jsonb(v_updated);
END;
$$;

REVOKE ALL ON FUNCTION
  public.acquire_run_lease(uuid, uuid, uuid, integer),
  public.reserve_operation_resources(uuid, uuid, uuid, integer, text, text, text, text, text, jsonb, integer, integer, integer, integer, integer, integer, integer, integer, integer, integer, boolean),
  public.reconcile_operation_journal(uuid, uuid, text, uuid, integer, jsonb, jsonb, bigint)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
  public.acquire_run_lease(uuid, uuid, uuid, integer),
  public.reserve_operation_resources(uuid, uuid, uuid, integer, text, text, text, text, text, jsonb, integer, integer, integer, integer, integer, integer, integer, integer, integer, integer, boolean),
  public.reconcile_operation_journal(uuid, uuid, text, uuid, integer, jsonb, jsonb, bigint)
TO service_role;
