-- Dynamic AI Agent Studio — Checkpoint 06 Atomic Commit Harness Configuration Extension
-- Extends commit_run_advance to atomically persist updated runtime harness_config and harness_config_version
-- on runs alongside checkpoints, steps, evidence, and adaptation events.

DROP FUNCTION IF EXISTS public.commit_run_advance(
  uuid,
  uuid,
  uuid,
  text,
  text,
  jsonb,
  integer,
  integer,
  integer,
  jsonb,
  boolean,
  jsonb,
  jsonb,
  jsonb,
  jsonb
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
  p_harness_config_version integer DEFAULT NULL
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

REVOKE ALL ON FUNCTION
  public.commit_run_advance(uuid, uuid, uuid, text, text, jsonb, integer, integer, integer, jsonb, boolean, jsonb, jsonb, jsonb, jsonb, jsonb, integer)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
  public.commit_run_advance(uuid, uuid, uuid, text, text, jsonb, integer, integer, integer, jsonb, boolean, jsonb, jsonb, jsonb, jsonb, jsonb, integer)
TO service_role;
