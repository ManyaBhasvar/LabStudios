import "server-only";
import {
  type ExtractedScholarshipRecord,
  extractedScholarshipBatchSchema,
} from "@/core/scholarship/schemas";
import type { AIGateway } from "@/providers/gateway";
import type { AIUsageMetadata } from "@/providers/types";

export interface ExtractScholarshipsResult {
  scholarships: ExtractedScholarshipRecord[];
  usage: AIUsageMetadata | null;
  attemptCount: number;
}

const MAX_SOURCE_EXTRACT_CHARS = 12_000;

export async function extractScholarshipsFromSourceText(params: {
  aiGateway: AIGateway;
  modelId?: string;
  sourceUrl: string;
  retrievedText: string;
  abortSignal?: AbortSignal;
}): Promise<ExtractScholarshipsResult> {
  const { aiGateway, modelId, sourceUrl, retrievedText, abortSignal } = params;

  const trimmedText = retrievedText.trim();
  if (!trimmedText) {
    return {
      scholarships: [],
      usage: null,
      attemptCount: 0,
    };
  }

  const boundedText = trimmedText.slice(0, MAX_SOURCE_EXTRACT_CHARS);

  const response = await aiGateway.generateStructured({
    modelId,
    systemInstruction: [
      "You are a precision scholarship requirement extractor.",
      "Extract ONLY scholarship details explicitly present in the provided source text.",
      "Never invent deadlines, years, income caps, academic score requirements, URLs, or benefits.",
      "Preserve exact academic score scale ('percentile' vs 'percentage' vs 'cgpa' vs 'gpa'); NEVER treat percentile as percentage.",
      "Extract requiredAdmittedPrograms (e.g. ['diploma', 'degree', 'undergraduate']) and requiredCompletedLevels (e.g. ['class_12']) whenever post-secondary admission or completion is required.",
      "Extract requiredDemographicGroup (e.g. 'female / girl students only') if explicitly restricted.",
      "For every extracted scholarship, set sourceUrl to the provided sourceUrl and quote a short verbatim supportingExcerpt copied directly from the source text.",
      "If no genuine scholarship program details appear in the text, return an empty scholarships array.",
    ].join(" "),
    input: JSON.stringify({
      sourceUrl,
      sourceText: boundedText,
    }),
    schema: extractedScholarshipBatchSchema,
    schemaName: "extracted_scholarships",
    temperature: 0,
    maxOutputTokens: 2048,
    timeoutMs: 45_000,
    abortSignal,
    retryPolicy: { maxRetries: 1, retryOnInvalidOutput: true },
  });

  const normalized = response.data.scholarships.map((item) => ({
    ...item,
    sourceUrl,
  }));

  return {
    scholarships: normalized,
    usage: response.usage,
    attemptCount: response.attemptCount,
  };
}
