import type { SupabaseClient } from "@supabase/supabase-js";
import { validateCheckpointForResume } from "@/core/checkpoints/validator";
import { listCheckpointsForOwner } from "@/lib/database/checkpoints";
import { listRunStepsForOwner } from "@/lib/database/run-steps";
import type { PrivateArtifactStorageService } from "@/lib/artifacts/storage";
import type { CheckpointRecord, RunRecord, RunStepRecord } from "@/types/run";

export interface LoadedValidatedCheckpoint {
  checkpoint: CheckpointRecord | null;
  usedFallbackOlderCheckpoint: boolean;
  laterCommittedStepsExist: boolean;
  valid: boolean;
  violations: string[];
  allCheckpoints: CheckpointRecord[];
  committedSteps: RunStepRecord[];
}

export class CheckpointManager {
  async loadAndValidateForResume(params: {
    client: SupabaseClient;
    artifactStorage: PrivateArtifactStorageService;
    run: RunRecord;
    ownerId: string;
  }): Promise<LoadedValidatedCheckpoint> {
    const { client, artifactStorage, run, ownerId } = params;

    const [checkpoints, committedSteps, artifacts] = await Promise.all([
      listCheckpointsForOwner(client, ownerId, run.id),
      listRunStepsForOwner(client, ownerId, run.id),
      artifactStorage.listArtifactsForRun(ownerId, run.id),
    ]);

    if (checkpoints.length === 0) {
      return {
        checkpoint: null,
        usedFallbackOlderCheckpoint: false,
        laterCommittedStepsExist: committedSteps.length > 0,
        valid: false,
        violations: ["Run has no persisted checkpoints to restore."],
        allCheckpoints: checkpoints,
        committedSteps,
      };
    }

    const latest = checkpoints[checkpoints.length - 1];
    const latestCheck = validateCheckpointForResume({
      checkpoint: latest,
      run,
      expectedOwnerId: ownerId,
      allCheckpoints: checkpoints,
      committedSteps,
      artifacts,
    });

    if (latestCheck.valid) {
      return {
        checkpoint: latest,
        usedFallbackOlderCheckpoint: false,
        laterCommittedStepsExist: false,
        valid: true,
        violations: [],
        allCheckpoints: checkpoints,
        committedSteps,
      };
    }

    // Check older valid checkpoint only after inspecting for later committed steps/side effects.
    for (let i = checkpoints.length - 2; i >= 0; i -= 1) {
      const candidate = checkpoints[i];
      const check = validateCheckpointForResume({
        checkpoint: candidate,
        run,
        expectedOwnerId: ownerId,
        allCheckpoints: checkpoints.slice(0, i + 1),
        committedSteps,
        artifacts,
      });
      if (check.valid) {
        const laterSteps = committedSteps.some(
          (s) => s.step_sequence > candidate.completed_step_index
        );
        return {
          checkpoint: candidate,
          usedFallbackOlderCheckpoint: true,
          laterCommittedStepsExist: laterSteps,
          valid: !laterSteps,
          violations: laterSteps
            ? [
                ...latestCheck.violations,
                `Older checkpoint #${candidate.checkpoint_sequence} precedes later committed step side effects and cannot be replayed blindly.`,
              ]
            : latestCheck.violations,
          allCheckpoints: checkpoints,
          committedSteps,
        };
      }
    }

    return {
      checkpoint: null,
      usedFallbackOlderCheckpoint: false,
      laterCommittedStepsExist: committedSteps.length > 0,
      valid: false,
      violations: latestCheck.violations,
      allCheckpoints: checkpoints,
      committedSteps,
    };
  }
}
