-- Dynamic AI Agent Studio — Checkpoint 02 Initial Schema
-- Eight core tables with strict relational integrity, ownership consistency,
-- non-negative counters, immutable run agent snapshots, and RLS deny-by-default.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Shared updated_at trigger function
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- Immutability guard for runs.agent_definition_snapshot
CREATE OR REPLACE FUNCTION public.prevent_run_snapshot_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.agent_definition_snapshot IS DISTINCT FROM OLD.agent_definition_snapshot THEN
    RAISE EXCEPTION 'runs.agent_definition_snapshot is immutable after creation'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

-- 1. Agents Table
CREATE TABLE IF NOT EXISTS public.agents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL,
  name text NOT NULL CHECK (char_length(trim(name)) > 0),
  description text NOT NULL DEFAULT '',
  instructions text NOT NULL DEFAULT '',
  knowledge_context jsonb NOT NULL DEFAULT '{}'::jsonb,
  model_config jsonb NOT NULL DEFAULT '{}'::jsonb,
  enabled_tools jsonb NOT NULL DEFAULT '[]'::jsonb,
  enabled_skills jsonb NOT NULL DEFAULT '[]'::jsonb,
  output_format jsonb NOT NULL DEFAULT '{}'::jsonb,
  success_criteria jsonb NOT NULL DEFAULT '[]'::jsonb,
  permissions jsonb NOT NULL DEFAULT '{}'::jsonb,
  resource_config jsonb NOT NULL DEFAULT '{}'::jsonb,
  template_id text NULL,
  definition_version integer NOT NULL DEFAULT 1 CHECK (definition_version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT agents_id_owner_unique UNIQUE (id, owner_id)
);

CREATE INDEX IF NOT EXISTS idx_agents_owner_created
  ON public.agents (owner_id, created_at DESC);

DROP TRIGGER IF EXISTS trg_agents_set_updated_at ON public.agents;
CREATE TRIGGER trg_agents_set_updated_at
  BEFORE UPDATE ON public.agents
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- 2. Runs Table
CREATE TABLE IF NOT EXISTS public.runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL,
  agent_id uuid NOT NULL,
  agent_definition_snapshot jsonb NOT NULL,
  user_request text NOT NULL CHECK (char_length(trim(user_request)) > 0),
  status text NOT NULL DEFAULT 'pending' CHECK (
    status IN (
      'pending',
      'running',
      'paused',
      'awaiting_input',
      'awaiting_approval',
      'completed',
      'partially_completed',
      'stopped',
      'failed'
    )
  ),
  current_stage text NOT NULL DEFAULT 'initialized',
  harness_config jsonb NOT NULL DEFAULT '{}'::jsonb,
  harness_config_version integer NOT NULL DEFAULT 1 CHECK (harness_config_version >= 1),
  execution_budgets jsonb NOT NULL DEFAULT '{}'::jsonb,
  usage_counters jsonb NOT NULL DEFAULT '{}'::jsonb,
  total_steps integer NOT NULL DEFAULT 0 CHECK (total_steps >= 0),
  total_tokens integer NOT NULL DEFAULT 0 CHECK (total_tokens >= 0),
  total_tool_calls integer NOT NULL DEFAULT 0 CHECK (total_tool_calls >= 0),
  cancellation_requested boolean NOT NULL DEFAULT false,
  execution_lease_token uuid NULL,
  execution_lease_expires_at timestamptz NULL,
  started_at timestamptz NULL,
  completed_at timestamptz NULL,
  error_info jsonb NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT runs_id_owner_unique UNIQUE (id, owner_id),
  CONSTRAINT runs_agent_owner_fk
    FOREIGN KEY (agent_id, owner_id)
    REFERENCES public.agents (id, owner_id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_runs_owner_created
  ON public.runs (owner_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_runs_agent_created
  ON public.runs (agent_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_runs_status
  ON public.runs (status);

DROP TRIGGER IF EXISTS trg_runs_set_updated_at ON public.runs;
CREATE TRIGGER trg_runs_set_updated_at
  BEFORE UPDATE ON public.runs
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_runs_immutable_snapshot ON public.runs;
CREATE TRIGGER trg_runs_immutable_snapshot
  BEFORE UPDATE ON public.runs
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_run_snapshot_mutation();

-- 3. Run Steps Table
CREATE TABLE IF NOT EXISTS public.run_steps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES public.runs (id) ON DELETE CASCADE,
  step_sequence integer NOT NULL CHECK (step_sequence >= 1),
  action_name text NOT NULL CHECK (char_length(trim(action_name)) > 0),
  action_fingerprint text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'running', 'completed', 'failed', 'skipped')
  ),
  input_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  output_payload jsonb NULL,
  failure_info jsonb NULL,
  started_at timestamptz NULL,
  completed_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT run_steps_run_sequence_unique UNIQUE (run_id, step_sequence),
  CONSTRAINT run_steps_id_run_unique UNIQUE (id, run_id)
);

CREATE INDEX IF NOT EXISTS idx_run_steps_run_seq
  ON public.run_steps (run_id, step_sequence ASC);

-- 4. Run Events Table
CREATE TABLE IF NOT EXISTS public.run_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES public.runs (id) ON DELETE CASCADE,
  event_sequence integer NOT NULL CHECK (event_sequence >= 1),
  event_type text NOT NULL CHECK (char_length(trim(event_type)) > 0),
  message text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT run_events_run_sequence_unique UNIQUE (run_id, event_sequence)
);

CREATE INDEX IF NOT EXISTS idx_run_events_run_seq
  ON public.run_events (run_id, event_sequence ASC);

-- 5. Checkpoints Table
CREATE TABLE IF NOT EXISTS public.checkpoints (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES public.runs (id) ON DELETE CASCADE,
  checkpoint_sequence integer NOT NULL CHECK (checkpoint_sequence >= 1),
  completed_step_index integer NOT NULL CHECK (completed_step_index >= 0),
  execution_state text NOT NULL CHECK (
    execution_state IN (
      'pending',
      'running',
      'paused',
      'awaiting_input',
      'awaiting_approval',
      'completed',
      'partially_completed',
      'stopped',
      'failed'
    )
  ),
  harness_config jsonb NOT NULL DEFAULT '{}'::jsonb,
  task_state jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT checkpoints_run_sequence_unique UNIQUE (run_id, checkpoint_sequence)
);

CREATE INDEX IF NOT EXISTS idx_checkpoints_run_seq
  ON public.checkpoints (run_id, checkpoint_sequence DESC);

-- 6. Evidence Table
CREATE TABLE IF NOT EXISTS public.evidence (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES public.runs (id) ON DELETE CASCADE,
  step_id uuid NULL,
  source_url text NULL,
  excerpt text NOT NULL DEFAULT '',
  source_reference jsonb NOT NULL DEFAULT '{}'::jsonb,
  verification_method text NOT NULL CHECK (
    verification_method IN (
      'url_fetch',
      'search_extract',
      'schema_check',
      'cross_reference',
      'manual_review',
      'other'
    )
  ),
  verification_status text NOT NULL DEFAULT 'unverified' CHECK (
    verification_status IN (
      'unverified',
      'verified',
      'contradicted',
      'stale',
      'failed'
    )
  ),
  retrieved_at timestamptz NOT NULL DEFAULT now(),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT evidence_step_run_fk
    FOREIGN KEY (step_id, run_id)
    REFERENCES public.run_steps (id, run_id)
    ON DELETE SET NULL (step_id)
);

CREATE INDEX IF NOT EXISTS idx_evidence_run_retrieved
  ON public.evidence (run_id, retrieved_at DESC);

-- 7. Artifacts Table
CREATE TABLE IF NOT EXISTS public.artifacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL,
  run_id uuid NOT NULL,
  file_name text NOT NULL CHECK (char_length(trim(file_name)) > 0),
  file_format text NOT NULL CHECK (char_length(trim(file_format)) > 0),
  mime_type text NOT NULL CHECK (char_length(trim(mime_type)) > 0),
  storage_reference text NOT NULL CHECK (char_length(trim(storage_reference)) > 0),
  file_size bigint NOT NULL DEFAULT 0 CHECK (file_size >= 0),
  status text NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'ready', 'failed', 'deleted')
  ),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT artifacts_run_owner_fk
    FOREIGN KEY (run_id, owner_id)
    REFERENCES public.runs (id, owner_id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_artifacts_owner_run
  ON public.artifacts (owner_id, run_id, created_at DESC);

-- 8. Approvals Table
CREATE TABLE IF NOT EXISTS public.approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL,
  run_id uuid NOT NULL,
  protected_action text NOT NULL CHECK (char_length(trim(protected_action)) > 0),
  target_resource text NOT NULL CHECK (char_length(trim(target_resource)) > 0),
  action_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  action_hash text NOT NULL CHECK (char_length(trim(action_hash)) > 0),
  status text NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'approved', 'rejected', 'expired', 'consumed')
  ),
  expires_at timestamptz NOT NULL,
  decided_at timestamptz NULL,
  consumed_at timestamptz NULL,
  idempotency_key text NOT NULL CHECK (char_length(trim(idempotency_key)) > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT approvals_run_owner_fk
    FOREIGN KEY (run_id, owner_id)
    REFERENCES public.runs (id, owner_id)
    ON DELETE CASCADE,
  CONSTRAINT approvals_run_idempotency_unique UNIQUE (run_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_approvals_owner_run_status
  ON public.approvals (owner_id, run_id, status);

-- Row Level Security and strict role grants
-- Demo sessions enforce ownership server-side; direct anon/authenticated access is denied.
ALTER TABLE public.agents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.run_steps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.run_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.checkpoints ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.artifacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.approvals ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
  public.agents,
  public.runs,
  public.run_steps,
  public.run_events,
  public.checkpoints,
  public.evidence,
  public.artifacts,
  public.approvals
FROM PUBLIC, anon, authenticated;

GRANT ALL ON TABLE
  public.agents,
  public.runs,
  public.run_steps,
  public.run_events,
  public.checkpoints,
  public.evidence,
  public.artifacts,
  public.approvals
TO service_role;
