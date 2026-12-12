import { describe, expect, it } from "vitest";
import { APP_IDENTITY, parsePublicAppConfig } from "@/lib/app-config";

describe("app-config", () => {
  it("exposes expected product identity metadata", () => {
    expect(APP_IDENTITY.name).toBe("Dynamic AI Agent Studio");
    expect(APP_IDENTITY.tagline).toBe(
      "You define the agent. We make it reliable."
    );
    expect(APP_IDENTITY.problemStatement).toBe("PS-04");
  });

  it("defaults appUrl when NEXT_PUBLIC_APP_URL is unset or blank", () => {
    expect(parsePublicAppConfig({})).toEqual({
      appUrl: "http://localhost:3000",
    });
    expect(parsePublicAppConfig({ NEXT_PUBLIC_APP_URL: "   " })).toEqual({
      appUrl: "http://localhost:3000",
    });
  });

  it("accepts and trims a valid NEXT_PUBLIC_APP_URL", () => {
    expect(
      parsePublicAppConfig({
        NEXT_PUBLIC_APP_URL: "  https://studio.example.com  ",
      })
    ).toEqual({
      appUrl: "https://studio.example.com",
    });
  });

  it("rejects an invalid NEXT_PUBLIC_APP_URL", () => {
    expect(() =>
      parsePublicAppConfig({ NEXT_PUBLIC_APP_URL: "not-a-valid-url" })
    ).toThrow();
  });
});
