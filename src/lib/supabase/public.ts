import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getRequiredPublicSupabaseEnv } from "@/lib/env/public";

export function createPublicSupabaseClient(
  env: Record<string, string | undefined> = process.env
): SupabaseClient {
  const { supabaseUrl, publishableKey } = getRequiredPublicSupabaseEnv(env);
  return createClient(supabaseUrl, publishableKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}
