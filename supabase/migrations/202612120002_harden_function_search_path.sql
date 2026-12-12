-- Harden trigger function search_path settings to prevent search_path hijacking.

ALTER FUNCTION public.set_updated_at() SET search_path = '';
ALTER FUNCTION public.prevent_run_snapshot_mutation() SET search_path = '';
