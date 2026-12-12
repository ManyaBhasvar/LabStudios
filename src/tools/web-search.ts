import "server-only";
import { parseTavilyConfig } from "@/lib/env/research";
import { EnvironmentConfigurationError } from "@/lib/env/server";
import { ToolError, normalizeToolError } from "@/tools/errors";
import {
  type WebSearchInput,
  type WebSearchOutput,
  validatePublicHttpUrl,
  webSearchInputSchema,
  webSearchOutputSchema,
} from "@/tools/schemas";
import type { AgentTool, ToolEvidenceReference } from "@/tools/types";

const TAVILY_SEARCH_URL = "https://api.tavily.com/search";

export interface WebSearchToolOptions {
  fetchFn?: typeof fetch;
  env?: Record<string, string | undefined>;
}

interface TavilySearchRawResult {
  title?: unknown;
  url?: unknown;
  content?: unknown;
  score?: unknown;
}

interface TavilySearchRawResponse {
  query?: unknown;
  results?: unknown;
}

export function createWebSearchTool(
  options: WebSearchToolOptions = {}
): AgentTool<WebSearchInput, WebSearchOutput> {
  const fetchFn = options.fetchFn ?? fetch;

  return {
    id: "web_search",
    name: "Live Web Search",
    description:
      "Search public web sources using Tavily Search and return normalized discovery results. Snippets are discovery information, not verified evidence.",
    inputSchema: webSearchInputSchema,
    outputSchema: webSearchOutputSchema,
    riskLevel: "read",
    requiresApproval: false,
    async execute(input, context) {
      let apiKey: string;
      try {
        apiKey = parseTavilyConfig(options.env).apiKey;
      } catch (err) {
        const message =
          err instanceof EnvironmentConfigurationError
            ? err.message
            : "Tavily configuration is invalid.";
        throw new ToolError({
          code: "CONFIGURATION_ERROR",
          message,
          retryable: false,
          toolId: "web_search",
          invocationId: context.invocationId,
          httpStatus: 503,
        });
      }

      const parsedInput = webSearchInputSchema.parse(input);

      let response: Response;
      try {
        response = await fetchFn(TAVILY_SEARCH_URL, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            query: parsedInput.query,
            search_depth: "basic",
            max_results: parsedInput.maxResults,
            include_answer: false,
            include_raw_content: false,
            include_images: false,
          }),
          signal: context.abortSignal,
        });
      } catch (err) {
        throw normalizeToolError(err, {
          toolId: "web_search",
          invocationId: context.invocationId,
        });
      }

      if (!response.ok) {
        const rawErrText = await response.text().catch(() => "");
        throw normalizeToolError(
          { status: response.status, message: rawErrText || response.statusText },
          {
            toolId: "web_search",
            invocationId: context.invocationId,
          }
        );
      }

      let rawJson: TavilySearchRawResponse;
      try {
        rawJson = (await response.json()) as TavilySearchRawResponse;
      } catch {
        throw new ToolError({
          code: "INVALID_TOOL_OUTPUT",
          message: "Tavily search returned malformed JSON.",
          retryable: false,
          toolId: "web_search",
          invocationId: context.invocationId,
        });
      }

      if (!rawJson || !Array.isArray(rawJson.results)) {
        throw new ToolError({
          code: "INVALID_TOOL_OUTPUT",
          message: "Tavily search response did not include a results array.",
          retryable: false,
          toolId: "web_search",
          invocationId: context.invocationId,
        });
      }

      const retrievedAt = new Date().toISOString();
      const normalizedResults: WebSearchOutput["results"] = [];
      const evidenceReferences: ToolEvidenceReference[] = [];

      for (const item of rawJson.results as TavilySearchRawResult[]) {
        if (typeof item?.url !== "string") {
          continue;
        }
        const urlCheck = validatePublicHttpUrl(item.url);
        if (!urlCheck.ok) {
          continue;
        }

        const title =
          typeof item.title === "string" && item.title.trim().length > 0
            ? item.title.trim().slice(0, 300)
            : urlCheck.normalizedUrl;
        const snippet =
          typeof item.content === "string"
            ? item.content.trim().slice(0, 1000)
            : "";
        const score =
          typeof item.score === "number" &&
          Number.isFinite(item.score) &&
          item.score >= 0 &&
          item.score <= 1
            ? item.score
            : null;

        normalizedResults.push({
          title,
          url: urlCheck.normalizedUrl,
          snippet,
          score,
        });

        evidenceReferences.push({
          sourceUrl: urlCheck.normalizedUrl,
          excerpt: snippet.slice(0, 300),
          verificationMethod: "search_extract",
          verificationStatus: "unverified",
          retrievedAt,
          isDiscoveryOnly: true,
        });

        if (normalizedResults.length >= parsedInput.maxResults) {
          break;
        }
      }

      return {
        data: {
          query: parsedInput.query,
          results: normalizedResults,
          retrievedAt,
          isDiscoveryOnly: true,
        },
        evidenceReferences,
        metadata: {
          resultCount: normalizedResults.length,
          discoveryOnly: true,
        },
      };
    },
  };
}
