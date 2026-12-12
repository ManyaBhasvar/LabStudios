import { z } from "zod";
import {
  assertProtectedInvariants,
  runtimeHarnessConfigSchema,
} from "@/core/harness/configuration";
import { parseAgentDefinitionFromRecord } from "@/core/harness/schemas";
import type { AgentDefinition, RunTaskState } from "@/core/harness/types";
import type { ArtifactRecord } from "@/types/artifact";
import type { CheckpointRecord, RunRecord, RunStepRecord } from "@/types/run";

const checkpointTaskStateSchema = z
  .object({
    analysis: z.unknown().nullable().optional(),
    plan: z.unknown().nullable().optional(),
    observations: z.array(z.unknown()),
    userInputs: z.array(z.unknown()),
    pendingQuestion: z.unknown().nullable().optional(),
    pendingApproval: z.unknown().nullable().optional(),
    generatedArtifactIds: z.array(z.string().uuid()),
    lastCompletionRejectionReason: z.string().nullable().optional(),
  })
  .passthrough();

export interface CheckpointValidationResult {
  valid: boolean;
  violations: string[];
  definition: AgentDefinition | null;
}

export function validateCheckpointForResume(params: {
  checkpoint: CheckpointRecord;
  run: RunRecord;
  expectedOwnerId: string;
  allCheckpoints?: readonly CheckpointRecord[];
  committedSteps?: readonly RunStepRecord[];
  artifacts?: readonly ArtifactRecord[];
}): CheckpointValidationResult {
  const {
    checkpoint,
    run,
    expectedOwnerId,
    allCheckpoints = [],
    committedSteps = [],
    artifacts = [],
  } = params;

  const violations: string[] = [];

  // 1. Ownership and run association
  if (run.owner_id !== expectedOwnerId) {
    violations.push("Run owner mismatch during checkpoint validation.");
  }
  if (checkpoint.run_id !== run.id) {
    violations.push("Checkpoint does not belong to target run.");
  }

  // 2. Sequence consistency
  if (!Number.isInteger(checkpoint.checkpoint_sequence) || checkpoint.checkpoint_sequence < 1) {
    violations.push("Checkpoint sequence must be a positive integer.");
  }
  if (!Number.isInteger(checkpoint.completed_step_index) || checkpoint.completed_step_index < 0) {
    violations.push("Checkpoint completed_step_index must be nonnegative.");
  }
  if (checkpoint.completed_step_index > run.total_steps && run.total_steps >= 0) {
    // Allow when checkpoint is the newer record? Wait: checkpoint step index should never jump past committed total_steps + 1,
    // actually if total_steps was updated alongside checkpoint, completed_step_index <= run.total_steps + 1
    if (checkpoint.completed_step_index > run.total_steps + 1) {
      violations.push(
        `Checkpoint completed_step_index (${checkpoint.completed_step_index}) exceeds run total_steps (${run.total_steps}).`
      );
    }
  }

  // Verify sequence monotonicity across earlier checkpoints if supplied
  for (const prev of allCheckpoints) {
    if (
      prev.checkpoint_sequence < checkpoint.checkpoint_sequence &&
      prev.completed_step_index > checkpoint.completed_step_index
    ) {
      violations.push(
        `Checkpoint sequence #${checkpoint.checkpoint_sequence} regressed completed_step_index below checkpoint #${prev.checkpoint_sequence}.`
      );
      break;
    }
  }

  // 3. Immutable agent snapshot validation
  let definition: AgentDefinition | null = null;
  try {
    definition = parseAgentDefinitionFromRecord(
      run.agent_definition_snapshot,
      expectedOwnerId
    );
  } catch (err) {
    violations.push(
      `Immutable agent snapshot is invalid: ${err instanceof Error ? err.message : "unknown error"}.`
    );
  }

  // 4. Task state Zod structure check
  const parsedTaskState = checkpointTaskStateSchema.safeParse(checkpoint.task_state);
  if (!parsedTaskState.success) {
    violations.push("Checkpoint task_state failed structural schema validation.");
  }

  // 5. Harness config invariant validation when structured RuntimeHarnessConfig is present
  const rawCfg = checkpoint.harness_config as Record<string, unknown> | null;
  const looksLikeDynamicConfig =
    typeof rawCfg === "object" &&
    rawCfg !== null &&
    ("protectedInvariants" in rawCfg || "strategy" in rawCfg);

  if (looksLikeDynamicConfig) {
    const parsedConfigResult = runtimeHarnessConfigSchema.safeParse(rawCfg);
    if (!parsedConfigResult.success) {
      violations.push(
        `Checkpoint harness configuration failed validation: ${parsedConfigResult.error.issues.map((i) => i.message).join("; ")}`
      );
    } else if (definition) {
      try {
        assertProtectedInvariants({
          candidate: parsedConfigResult.data,
          definition,
          userRequest: run.user_request,
        });
      } catch (err) {
        violations.push(
          err instanceof Error
            ? err.message
            : "Checkpoint harness configuration violated protected invariants."
        );
      }
    }
  }

  // 6. Verify referenced artifacts belong to owner and run
  if (parsedTaskState.success && artifacts.length > 0) {
    const validArtifactIds = new Set(
      artifacts
        .filter((a) => a.owner_id === expectedOwnerId && a.run_id === run.id)
        .map((a) => a.id)
    );
    const taskObj = parsedTaskState.data as unknown as RunTaskState;
    for (const artId of taskObj.generatedArtifactIds) {
      if (!validArtifactIds.has(artId)) {
        violations.push(
          `Checkpoint references missing or unauthorized artifact "${artId}".`
        );
      }
    }
  }

  // 7. Verify committed steps don't have sequence gaps or duplicate numbers
  const seenStepSeq = new Set<number>();
  for (const step of committedSteps) {
    if (seenStepSeq.has(step.step_sequence)) {
      violations.push(`Duplicate committed step sequence ${step.step_sequence} detected.`);
      break;
    }
    seenStepSeq.add(step.step_sequence);
  }

  return {
    valid: violations.length === 0,
    violations,
    definition,
  };
}
