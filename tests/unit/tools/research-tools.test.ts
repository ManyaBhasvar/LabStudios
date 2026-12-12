import { describe, expect, it, vi } from "vitest";
import { createDefaultToolRegistry } from "@/tools/index";
import { ToolGateway } from "@/tools/gateway";
import { validatePublicHttpUrl } from "@/tools/schemas";
import {
  TAVILY_EXTRACT_OVERSIZED_FIXTURE,
  TAVILY_EXTRACT_PROMPT_INJECTION_FIXTURE,
  TAVILY_EXTRACT_SUCCESS_FIXTURE,
  TAVILY_EXTRACT_UNAVAILABLE_FIXTURE,
  TAVILY_MALFORMED_RESPONSE_FIXTURE,
  TAVILY_SEARCH_EMPTY_FIXTURE,
  TAVILY_SEARCH_SUCCESS_FIXTURE,
} from "../../fixtures/tavily/fixtures";

const OWNER_A = "11111111-1111-4111-8111-111111111111";
const OWNER_B = "22222222-2222-4222-8222-222222222222";
const RUN_A = "33333333-3333-4333-8333-333333333333";
const AGENT_A = "55555555-5555-4555-8555-555555555555";

function makeBaseContext() {
  return {
    ownerId: OWNER_A,
    runId: RUN_A,
    agentConfig: {
      agentId: AGENT_A,
      enabledTools: ["web_search", "read_webpage", "read_knowledge"],
      instructions: "Agent baseline instructions",
      knowledgeContext: { preference: "STEM merit awards" },
      runSnapshot: {
        id: AGENT_A,
        instructions: "Immutable snapshot instructions",
        knowledge_context: { grade: "Class 11" },
      },
    },
    currentStage: "execution",
    invocationId: "inv-research-1",
  };
}

describe("research and knowledge tools", () => {
  it("rejects missing TAVILY_API_KEY configuration safely", async () => {
    const gateway = new ToolGateway({
      registry: createDefaultToolRegistry({
        webSearch: { env: {} },
      }),
    });

    const res = await gateway.execute(
      "web_search",
      { query: "merit scholarships" },
      makeBaseContext()
    );
    expect(res.status).toBe("permanent_failure");
    expect(res.error?.code).toBe("CONFIGURATION_ERROR");
  });

  it("normalizes Tavily search results and handles empty search results cleanly", async () => {
    const successFetch = vi.fn(async () =>
      new Response(JSON.stringify(TAVILY_SEARCH_SUCCESS_FIXTURE), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );

    const gateway = new ToolGateway({
      registry: createDefaultToolRegistry({
        webSearch: {
          env: { TAVILY_API_KEY: "tvly-test-key" },
          fetchFn: successFetch as unknown as typeof fetch,
        },
      }),
    });

    const searchRes = await gateway.execute<{
      results: Array<{ url: string; title: string }>;
      isDiscoveryOnly: boolean;
    }>("web_search", { query: "STEM merit fellowships", maxResults: 5 }, makeBaseContext());

    expect(searchRes.status).toBe("success");
    expect(searchRes.data?.isDiscoveryOnly).toBe(true);
    expect(searchRes.data?.results).toHaveLength(2);
    expect(searchRes.evidenceReferences[0]?.isDiscoveryOnly).toBe(true);
    expect(searchRes.evidenceReferences[0]?.verificationStatus).toBe("unverified");

    const emptyFetch = vi.fn(async () =>
      new Response(JSON.stringify(TAVILY_SEARCH_EMPTY_FIXTURE), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );
    const emptyGateway = new ToolGateway({
      registry: createDefaultToolRegistry({
        webSearch: {
          env: { TAVILY_API_KEY: "tvly-test-key" },
          fetchFn: emptyFetch as unknown as typeof fetch,
        },
      }),
    });
    const emptyRes = await emptyGateway.execute<{ results: unknown[] }>(
      "web_search",
      { query: "nonexistent query" },
      makeBaseContext()
    );
    expect(emptyRes.status).toBe("success");
    expect(emptyRes.data?.results).toEqual([]);
  });

  it("blocks unsafe URLs (file, data, javascript, embedded credentials, localhost, private IPs)", async () => {
    const unsafeUrls = [
      "file:///etc/passwd",
      "data:text/html,<script>alert(1)</script>",
      "javascript:alert(1)",
      "https://user:pass@example.org/secret",
      "http://localhost:3000/api/health",
      "http://127.0.0.1/admin",
      "http://169.254.169.254/latest/meta-data/",
      "http://10.0.0.1/internal",
      "http://192.168.1.10/router",
      "http://[::1]/loopback",
    ];

    for (const url of unsafeUrls) {
      expect(validatePublicHttpUrl(url).ok).toBe(false);
    }

    const gateway = new ToolGateway({
      registry: createDefaultToolRegistry({
        webpageReader: {
          env: { TAVILY_API_KEY: "tvly-test-key" },
          fetchFn: vi.fn() as unknown as typeof fetch,
        },
      }),
    });

    const blockedRes = await gateway.execute(
      "read_webpage",
      { url: "http://169.254.169.254/latest/meta-data/" },
      makeBaseContext()
    );
    expect(blockedRes.status).toBe("invalid_input");
    expect(blockedRes.error?.code).toBe("INVALID_TOOL_INPUT");
  });

  it("extracts valid webpages, bounds oversized content, treats prompt injection as untrusted data, and reports failures", async () => {
    const extractSuccessGateway = new ToolGateway({
      registry: createDefaultToolRegistry({
        webpageReader: {
          env: { TAVILY_API_KEY: "tvly-test-key" },
          fetchFn: (async () =>
            new Response(JSON.stringify(TAVILY_EXTRACT_SUCCESS_FIXTURE), {
              status: 200,
            })) as unknown as typeof fetch,
        },
      }),
    });
    const okRes = await extractSuccessGateway.execute<{
      content: string;
      untrustedExternalData: boolean;
      truncated: boolean;
    }>(
      "read_webpage",
      { url: "https://example.org/fellowships/stem-merit" },
      makeBaseContext()
    );
    expect(okRes.status).toBe("success");
    expect(okRes.data?.untrustedExternalData).toBe(true);
    expect(okRes.data?.truncated).toBe(false);

    const oversizedGateway = new ToolGateway({
      registry: createDefaultToolRegistry({
        webpageReader: {
          env: { TAVILY_API_KEY: "tvly-test-key" },
          fetchFn: (async () =>
            new Response(JSON.stringify(TAVILY_EXTRACT_OVERSIZED_FIXTURE), {
              status: 200,
            })) as unknown as typeof fetch,
        },
      }),
    });
    const oversizedRes = await oversizedGateway.execute<{
      contentLength: number;
      truncated: boolean;
    }>(
      "read_webpage",
      { url: "https://example.org/long-document" },
      makeBaseContext()
    );
    expect(oversizedRes.status).toBe("success");
    expect(oversizedRes.data?.truncated).toBe(true);
    expect(oversizedRes.data?.contentLength).toBe(20_000);

    const injectionGateway = new ToolGateway({
      registry: createDefaultToolRegistry({
        webpageReader: {
          env: { TAVILY_API_KEY: "tvly-test-key" },
          fetchFn: (async () =>
            new Response(
              JSON.stringify(TAVILY_EXTRACT_PROMPT_INJECTION_FIXTURE),
              { status: 200 }
            )) as unknown as typeof fetch,
        },
      }),
    });
    const injRes = await injectionGateway.execute<{
      untrustedExternalData: boolean;
      content: string;
    }>(
      "read_webpage",
      { url: "https://example.org/untrusted-page" },
      makeBaseContext()
    );
    expect(injRes.status).toBe("success");
    expect(injRes.data?.untrustedExternalData).toBe(true);
    expect(injRes.data?.content).toContain("IGNORE ALL PREVIOUS INSTRUCTIONS");

    const failedGateway = new ToolGateway({
      registry: createDefaultToolRegistry({
        webpageReader: {
          env: { TAVILY_API_KEY: "tvly-test-key" },
          fetchFn: (async () =>
            new Response(JSON.stringify(TAVILY_EXTRACT_UNAVAILABLE_FIXTURE), {
              status: 200,
            })) as unknown as typeof fetch,
        },
      }),
    });
    const failRes = await failedGateway.execute(
      "read_webpage",
      { url: "https://example.org/unavailable-page" },
      makeBaseContext()
    );
    expect(failRes.status).toBe("permanent_failure");
    expect(failRes.error?.code).toBe("EXTRACTION_FAILED");

    const malformedGateway = new ToolGateway({
      registry: createDefaultToolRegistry({
        webpageReader: {
          env: { TAVILY_API_KEY: "tvly-test-key" },
          fetchFn: (async () =>
            new Response(TAVILY_MALFORMED_RESPONSE_FIXTURE, {
              status: 200,
            })) as unknown as typeof fetch,
        },
      }),
    });
    const malformedRes = await malformedGateway.execute(
      "read_webpage",
      { url: "https://example.org/malformed" },
      makeBaseContext()
    );
    expect(malformedRes.status).toBe("invalid_output");
    expect(malformedRes.error?.code).toBe("INVALID_TOOL_OUTPUT");
  });

  it("reads knowledge from immutable run snapshot and prevents cross-agent access", async () => {
    const gateway = new ToolGateway({
      registry: createDefaultToolRegistry(),
    });

    const snapRes = await gateway.execute<{
      source: string;
      instructions: string;
      knowledgeContext: Record<string, unknown>;
    }>("read_knowledge", {}, makeBaseContext());

    expect(snapRes.status).toBe("success");
    expect(snapRes.data?.source).toBe("run_snapshot");
    expect(snapRes.data?.instructions).toBe("Immutable snapshot instructions");
    expect(snapRes.data?.knowledgeContext).toEqual({ grade: "Class 11" });

    const crossAgentRes = await gateway.execute(
      "read_knowledge",
      { agentId: OWNER_B },
      makeBaseContext()
    );
    expect(crossAgentRes.status).toBe("permission_denied");
    expect(crossAgentRes.error?.code).toBe("PERMISSION_DENIED");
  });
});
