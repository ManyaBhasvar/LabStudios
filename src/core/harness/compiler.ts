import {
  CapabilityEngine,
  determineExecutionStageForState,
} from "@/core/capabilities/capability-engine";
import { estimateJsonTokens, estimateTextTokens } from "@/core/context/token-estimator";
import {
  type HarnessStrategy,
  type RuntimeHarnessConfig,
  assertProtectedInvariants,
  hashObjective,
  runtimeHarnessConfigSchema,
} from "@/core/harness/configuration";
import type {
  AgentDefinition,
  BudgetLimits,
  RunTaskState,
} from "@/core/harness/types";
import { selectActiveSkills } from "@/core/skills/selector";
import type { ToolRegistry } from "@/tools/registry";

export interface CompileDynamicHarnessInput {
  definition: AgentDefinition;
  userRequest: string;
  taskState: RunTaskState;
  registry: ToolRegistry;
  limits: BudgetLimits;
}

const COMPARISON_KEYWORDS =
  /\b(compare|comparison|shortlist|table|ranking|spreadsheet|excel|xlsx|courses|scholarships|list)\b/i;

function selectInitialStrategy(params: {
  definition: AgentDefinition;
  userRequest: string;
}): HarnessStrategy {
  const { definition, userRequest } = params;
  const enabled = new Set(definition.enabledTools);
  const hasResearch = enabled.has("web_search") || enabled.has("read_webpage");
  const hasKnowledge =
    enabled.has("read_knowledge") ||
    Object.keys(definition.knowledgeContext).length > 0;

  if (hasResearch) {
    if (
      definition.outputFormat.type === "spreadsheet" ||
      COMPARISON_KEYWORDS.test(userRequest)
    ) {
      return "research_and_compare";
    }
    return "research_and_verify";
  }

  if (hasKnowledge) {
    return "knowledge_synthesis";
  }

  return "direct_deliverable";
}

function buildVerificationRequirements(definition: AgentDefinition): string[] {
  const reqs: string[] = [];
  if (definition.outputFormat.type === "spreadsheet") {
    reqs.push("require_ready_xlsx_artifact");
  } else {
    reqs.push("require_ready_markdown_artifact");
  }

  const enabled = new Set(definition.enabledTools);
  if (enabled.has("read_webpage")) {
    reqs.push("require_source_extraction_when_available");
  } else if (enabled.has("web_search")) {
    reqs.push("preserve_discovery_url_provenance");
  }

  if (definition.successCriteria.length > 0) {
    reqs.push("check_agent_success_criteria_count");
  }

  return reqs;
}

export function compileDynamicHarness(
  input: CompileDynamicHarnessInput
): RuntimeHarnessConfig {
  const { definition, userRequest, taskState, registry, limits } = input;

  // Validate every declared tool in definition exists in ToolRegistry
  for (const toolId of definition.enabledTools) {
    if (!registry.has(toolId)) {
      throw new Error(
        `Dynamic Harness Compiler rejected unregistered tool "${toolId}".`
      );
    }
  }

  const capabilityEngine = new CapabilityEngine();
  const executionStage = determineExecutionStageForState({
    definition,
    taskState,
  });
  const strategy = selectInitialStrategy({ definition, userRequest });

  const activeTools = capabilityEngine.selectActiveTools({
    definition,
    registry,
    executionStage,
    taskState,
  });

  const activeSkills = selectActiveSkills({
    definition,
    userRequest,
    executionStage,
    activeTools,
  });

  const protectedBaseTokens =
    estimateTextTokens(definition.instructions) +
    estimateTextTokens(userRequest) +
    estimateJsonTokens(definition.knowledgeContext);
  const targetTokens = Math.min(
    14_000,
    Math.max(8000, Math.ceil(protectedBaseTokens * 1.6) + 4000)
  );

  const config = runtimeHarnessConfigSchema.parse({
    version: 1,
    executionMode: "automatic",
    strategy,
    executionStage,
    activeTools,
    activeSkills,
    contextPolicy: {
      targetTokens,
      maxOutputTokensReserve: Math.min(
        4096,
        definition.modelConfig.maxOutputTokens ?? 2048
      ),
      retainRecentObservations: 5,
      compactionEnabled: true,
      protectOriginalObjective: true,
    },
    verificationRequirements: buildVerificationRequirements(definition),
    adaptationPolicy: {
      loopDetectionEnabled: true,
      maxSameActionFailures: 2,
      replanningEnabled: limits.maxSteps >= 3 && limits.maxModelCalls >= 4,
      maxReplansPerRun: 3,
    },
    protectedInvariants: {
      ownerId: definition.ownerId,
      originalObjectiveHash: hashObjective(userRequest),
      snapshotVersion: definition.definitionVersion,
      allowDestructiveActions: false,
    },
  });

  assertProtectedInvariants({
    candidate: config,
    definition,
    userRequest,
  });

  return config;
}
