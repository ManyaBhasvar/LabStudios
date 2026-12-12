import { describe, expect, it } from "vitest";
import { createDefaultToolGateway } from "@/tools/index";

describe("Live Tavily Search & Extract integration", () => {
  it(
    "performs a genuine web search and extracts content from a public result URL",
    async () => {
      const gateway = createDefaultToolGateway();
      const baseContext = {
        ownerId: "11111111-1111-4111-8111-111111111111",
        runId: "33333333-3333-4333-8333-333333333333",
        agentConfig: {
          agentId: "55555555-5555-4555-8555-555555555555",
          enabledTools: ["web_search", "read_webpage"],
        },
        currentStage: "execution",
        timeoutMs: 25_000,
      };

      // 1. Small genuine web search
      const searchResult = await gateway.execute<{
        query: string;
        results: Array<{ title: string; url: string; snippet: string }>;
        retrievedAt: string;
        isDiscoveryOnly: true;
      }>(
        "web_search",
        {
          query: "MIT OpenCourseWare official free online courses",
          maxResults: 3,
        },
        {
          ...baseContext,
          invocationId: `tavily-search-${Date.now()}`,
        }
      );

      if (searchResult.status !== "success") {
        throw new Error(
          `Tavily search failed (${searchResult.error?.code}): ${searchResult.error?.message}`
        );
      }
      expect(searchResult.status).toBe("success");
      expect(searchResult.data).not.toBeNull();
      expect(searchResult.data!.isDiscoveryOnly).toBe(true);
      expect(searchResult.data!.results.length).toBeGreaterThan(0);

      const targetUrl = searchResult.data!.results[0]!.url;

      // 2. Actual webpage extraction on selected public URL
      const extractResult = await gateway.execute<{
        requestedUrl: string;
        sourceUrl: string;
        content: string;
        contentLength: number;
        truncated: boolean;
        status: "success";
      }>(
        "read_webpage",
        { url: targetUrl },
        {
          ...baseContext,
          invocationId: `tavily-extract-${Date.now()}`,
        }
      );

      expect(extractResult.status).toBe("success");
      expect(extractResult.data).not.toBeNull();
      expect(extractResult.data!.contentLength).toBeGreaterThan(50);

      console.info(
        JSON.stringify({
          searchResultCount: searchResult.data!.results.length,
          searchDurationMs: searchResult.durationMs,
          extractedUrl: extractResult.data!.sourceUrl,
          extractedContentLength: extractResult.data!.contentLength,
          extractTruncated: extractResult.data!.truncated,
          extractDurationMs: extractResult.durationMs,
        })
      );
    },
    45_000
  );
});
