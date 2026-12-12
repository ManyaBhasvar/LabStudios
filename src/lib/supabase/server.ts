import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  EnvironmentConfigurationError,
  parseServerSupabaseConfig,
} from "@/lib/env/server";
import { DatabaseError } from "@/lib/database/errors";

export function createServerSupabaseClient(
  env: Record<string, string | undefined> = process.env
): SupabaseClient {
  let config: ReturnType<typeof parseServerSupabaseConfig>;
  try {
    config = parseServerSupabaseConfig(env);
  } catch (error) {
    const message =
      error instanceof EnvironmentConfigurationError
        ? error.message
        : "Database configuration is invalid.";
    throw new DatabaseError("CONFIGURATION_ERROR", message, 503);
  }

  return createClient(config.supabaseUrl, config.serverKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}
