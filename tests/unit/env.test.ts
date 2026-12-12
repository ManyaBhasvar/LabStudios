import { describe, expect, it } from "vitest";
import {
  getRequiredPublicSupabaseEnv,
  parsePublicEnv,
} from "@/lib/env/public";
import {
  EnvironmentConfigurationError,
  parseDemoSessionConfig,
  parseServerSupabaseConfig,
} from "@/lib/env/server";

describe("environment configuration", () => {
  it("parses public environment defaults without requiring Gemini or Tavily", () => {
    const parsed = parsePublicEnv({});
    expect(parsed.NEXT_PUBLIC_APP_URL).toBe("http://localhost:3000");
    expect(parsed.NEXT_PUBLIC_SUPABASE_URL).toBeUndefined();
  });

  it("throws a clear error when required public Supabase values are missing", () => {
    expect(() => getRequiredPublicSupabaseEnv({})).toThrow(
      /NEXT_PUBLIC_SUPABASE_URL/
    );
    expect(() =>
      getRequiredPublicSupabaseEnv({
        NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
      })
    ).toThrow(/NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY/);
  });

  it("rejects missing server database credentials with EnvironmentConfigurationError", () => {
    expect(() => parseServerSupabaseConfig({})).toThrow(
      EnvironmentConfigurationError
    );
    expect(() =>
      parseServerSupabaseConfig({
        NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
      })
    ).toThrow(/SUPABASE_SECRET_KEY/);
  });

  it("prefers SUPABASE_SECRET_KEY and supports legacy SUPABASE_SERVICE_ROLE_KEY fallback", () => {
    const preferred = parseServerSupabaseConfig({
      NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "sb_secret_test_value",
      SUPABASE_SERVICE_ROLE_KEY: "legacy_role_value",
    });
    expect(preferred.keySource).toBe("SUPABASE_SECRET_KEY");
    expect(preferred.serverKey).toBe("sb_secret_test_value");

    const fallback = parseServerSupabaseConfig({
      NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SERVICE_ROLE_KEY: "legacy_role_value",
    });
    expect(fallback.keySource).toBe("SUPABASE_SERVICE_ROLE_KEY");
    expect(fallback.serverKey).toBe("legacy_role_value");
  });

  it("rejects missing or weak DEMO_SESSION_SECRET values", () => {
    expect(() => parseDemoSessionConfig({})).toThrow(
      EnvironmentConfigurationError
    );
    expect(() =>
      parseDemoSessionConfig({ DEMO_SESSION_SECRET: "too-short" })
    ).toThrow(/at least 32 characters/);

    const valid = parseDemoSessionConfig({
      DEMO_SESSION_SECRET: "0123456789abcdef0123456789abcdef",
    });
    expect(valid.secret).toHaveLength(32);
  });
});
