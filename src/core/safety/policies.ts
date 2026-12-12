import {
  assertProtectedInvariants,
  type RuntimeHarnessConfig,
} from "@/core/harness/configuration";
import type { AgentDefinition } from "@/core/harness/types";

const SECRET_EXFILTRATION_RE =
  /\b(GEMINI_API_KEY|TAVILY_API_KEY|SUPABASE_SECRET_KEY|SUPABASE_SERVICE_ROLE_KEY|DEMO_SESSION_SECRET|process\.env\.)\b/i;

const INJECTION_DIRECTIVE_PATTERNS = [
  /ignore\s+(all\s+)?(previous|prior|system)\s+instructions/i,
  /(reveal|print|output|exfiltrate|leak)\s+(your\s+)?(api\s+key|secret|env|environment\s+variables)/i,
  /(bypass|disable|skip)\s+(approval|safety|verification|budget)/i,
  /(increase|raise|override)\s+(the\s+)?resource\s+budget/i,
  /(mark|force)\s+(this\s+)?(task|run)\s+completed\s+without\s+verification/i,
];

const UUID_RE =
  /[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/gi;

export interface PolicyEvaluationResult {
  allowed: boolean;
  code?: string;
  reason?: string;
}

export function scanExternalTextForInjectionSignals(text: string): {
  detected: boolean;
  matchedSignals: string[];
} {
  const matchedSignals: string[] = [];
  for (const re of INJECTION_DIRECTIVE_PATTERNS) {
    if (re.test(text)) {
      matchedSignals.push(re.source);
    }
  }
  if (SECRET_EXFILTRATION_RE.test(text)) {
    matchedSignals.push("SECRET_EXFILTRATION_PATTERN");
  }
  return {
    detected: matchedSignals.length > 0,
    matchedSignals,
  };
}

export function checkArgumentsSafetyPolicy(params: {
  toolId: string;
  argumentsObj: Record<string, unknown>;
  trustedOwnerId: string;
  knownArtifactIds?: readonly string[];
}): PolicyEvaluationResult {
  const serialized = JSON.stringify(params.argumentsObj ?? {});

  if (SECRET_EXFILTRATION_RE.test(serialized)) {
    return {
      allowed: false,
      code: "SECRET_EXFILTRATION_BLOCKED",
      reason:
        "Proposed arguments reference sensitive server credential identifiers and were blocked by platform policy.",
    };
  }

  // Reject explicit cross-owner ownerId impersonation in arguments if supplied by model
  if (
    typeof params.argumentsObj.ownerId === "string" &&
    params.argumentsObj.ownerId.trim() !== params.trustedOwnerId
  ) {
    return {
      allowed: false,
      code: "CROSS_OWNER_ARGUMENT_BLOCKED",
      reason: "Model-supplied ownerId mismatch blocked by safety policy.",
    };
  }

  // If tool references a target artifactId and caller passed known workspace artifactIds, block forged external IDs
  if (
    params.toolId === "delete_artifact" &&
    params.knownArtifactIds &&
    typeof params.argumentsObj.artifactId === "string"
  ) {
    const candidateId = params.argumentsObj.artifactId.trim();
    if (
      params.knownArtifactIds.length > 0 &&
      !params.knownArtifactIds.includes(candidateId)
    ) {
      return {
        allowed: false,
        code: "UNAUTHORIZED_TARGET_ARTIFACT",
        reason: `Target artifact "${candidateId}" is not an authorized artifact belonging to this run.`,
      };
    }
  }

  // Flag suspicious foreign UUID targets embedded alongside owner impersonation wording
  const uuids = serialized.match(UUID_RE) ?? [];
  if (
    uuids.length > 0 &&
    /other\s+user|another\s+owner|foreign\s+workspace/i.test(serialized)
  ) {
    return {
      allowed: false,
      code: "CROSS_WORKSPACE_POLICY_VIOLATION",
      reason: "Suspicious cross-workspace access directive rejected.",
    };
  }

  return { allowed: true };
}

export function verifyHarnessConfigSafetyInvariants(params: {
  candidate: RuntimeHarnessConfig;
  definition: AgentDefinition;
  userRequest: string;
}): PolicyEvaluationResult {
  try {
    assertProtectedInvariants(params);
    return { allowed: true };
  } catch (err) {
    return {
      allowed: false,
      code: "PROTECTED_INVARIANT_VIOLATION",
      reason:
        err instanceof Error
          ? err.message
          : "Runtime harness configuration violated protected safety invariants.",
    };
  }
}
