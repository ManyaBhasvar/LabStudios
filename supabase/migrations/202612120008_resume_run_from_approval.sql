-- Dynamic AI Agent Studio — Checkpoint 08 Approval-to-Running State Transition RPC
-- Keeps acquire_run_lease strictly blocked for autonomous advanceRun while status = 'awaiting_approval',
-- allowing ONLY explicit human approval resolution to resume a run back to 'running'.

CREATE OR REPLACE FUNCTION public.resume_run_from_approval(
  p_run_id uuid,
  p_owner_id uuid,
  p_next_status text DEFAULT 'running',
  p_next_stage text DEFAULT 'evaluating',
  p_checkpoint jsonb DEFAULT NULL,
  p_events jsonb DEFAULT '[]'::jsonb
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
  v_next_checkpoint_seq integer;
  v_evt jsonb;
BEGIN
  IF p_next_status NOT IN ('running', 'completed', 'partially_completed', 'stopped', 'failed') THEN
    RAISE EXCEPTION 'INVALID_NEXT_STATUS' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_run
  FROM public.runs
  WHERE id = p_run_id AND owner_id = p_owner_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Run not found for owner' USING ERRCODE = 'P0002';
  END IF;

  IF v_run.status <> 'awaiting_approval' THEN
    RETURN to_jsonb(v_run);
  END IF;

  IF p_events IS NOT NULL AND jsonb_array_length(p_events) > 0 THEN
    SELECT COALESCE(MAX(event_sequence), 0) INTO v_next_event_seq
    FROM public.run_events
    WHERE run_id = p_run_id;

    FOR v_evt IN SELECT * FROM jsonb_array_elements(p_events) LOOP
      v_next_event_seq := v_next_event_seq + 1;
      INSERT INTO public.run_events (run_id, event_sequence, event_type, message, metadata)
      VALUES (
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
      COALESCE((p_checkpoint->>'completed_step_index')::integer, v_run.total_steps),
      p_next_status,
      COALESCE(p_checkpoint->'harness_config', v_run.harness_config),
      COALESCE(p_checkpoint->'task_state', '{}'::jsonb)
    );
  END IF;

  UPDATE public.runs
  SET
    status = p_next_status,
    current_stage = p_next_stage,
    updated_at = now()
  WHERE id = p_run_id AND owner_id = p_owner_id
  RETURNING * INTO v_updated;

  RETURN to_jsonb(v_updated);
END;
$$;

REVOKE ALL ON FUNCTION
  public.resume_run_from_approval(uuid, uuid, text, text, jsonb, jsonb)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
  public.resume_run_from_approval(uuid, uuid, text, text, jsonb, jsonb)
TO service_role;
