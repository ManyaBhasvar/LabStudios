import { describe, expect, it } from "vitest";
import {
  DatabaseError,
  sanitizeDatabaseError,
} from "@/lib/database/errors";
import {
  assertRecordOwnership,
  assertValidOwnerId,
} from "@/lib/database/ownership";
import {
  RUN_STATUSES,
  runStatusSchema,
  runStepStatusSchema,
} from "@/types/run";
import { verificationStatusSchema } from "@/types/evidence";
import { artifactStatusSchema } from "@/types/artifact";
import { approvalStatusSchema } from "@/types/approval";

describe("database contracts and safe error handling", () => {
  it("validates all expected run execution states and rejects invalid ones", () => {
    expect(RUN_STATUSES).toEqual([
      "pending",
      "running",
      "paused",
      "awaiting_input",
      "awaiting_approval",
      "completed",
      "partially_completed",
      "stopped",
      "failed",
    ]);

    for (const status of RUN_STATUSES) {
      expect(runStatusSchema.parse(status)).toBe(status);
    }

    expect(() => runStatusSchema.parse("unknown_state")).toThrow();
    expect(() => runStepStatusSchema.parse("completed")).not.toThrow();
    expect(() => verificationStatusSchema.parse("verified")).not.toThrow();
    expect(() => artifactStatusSchema.parse("ready")).not.toThrow();
    expect(() => approvalStatusSchema.parse("consumed")).not.toThrow();
  });

  it("sanitizes PostgreSQL and connection errors without leaking secrets or internals", () => {
    const uniqueErr = sanitizeDatabaseError({
      code: "23505",
      message:
        'duplicate key value violates unique constraint "run_steps_run_sequence_unique" postgresql://postgres:secret@host/db',
    });
    expect(uniqueErr).toBeInstanceOf(DatabaseError);
    expect(uniqueErr.code).toBe("CONFLICT");
    expect(uniqueErr.statusCode).toBe(409);
    expect(uniqueErr.message).not.toContain("postgresql://");
    expect(uniqueErr.message).not.toContain("secret");

    const fkErr = sanitizeDatabaseError({ code: "23503", message: "fk fail" });
    expect(fkErr.code).toBe("CONSTRAINT_VIOLATION");
    expect(fkErr.statusCode).toBe(400);

    const rlsErr = sanitizeDatabaseError({ code: "42501", message: "rls" });
    expect(rlsErr.code).toBe("FORBIDDEN_OWNERSHIP");
    expect(rlsErr.statusCode).toBe(403);

    const timeoutErr = sanitizeDatabaseError(new Error("Request timed out"));
    expect(timeoutErr.code).toBe("TIMEOUT");
    expect(timeoutErr.statusCode).toBe(504);

    const unknownErr = sanitizeDatabaseError(
      new Error("Secret token sb_secret_xyz leaked")
    );
    expect(unknownErr.code).toBe("UNKNOWN_DATABASE_ERROR");
    expect(unknownErr.message).not.toContain("sb_secret_xyz");
  });

  it("enforces valid owner IDs and record ownership", () => {
    const ownerA = "11111111-1111-4111-8111-111111111111";
    const ownerB = "22222222-2222-4222-8222-222222222222";

    expect(assertValidOwnerId(ownerA)).toBe(ownerA);
    expect(() => assertValidOwnerId("not-a-uuid")).toThrow(DatabaseError);

    expect(assertRecordOwnership({ owner_id: ownerA }, ownerA)).toEqual({
      owner_id: ownerA,
    });
    expect(() => assertRecordOwnership(null, ownerA)).toThrow(/not found/i);
    expect(() =>
      assertRecordOwnership({ owner_id: ownerB }, ownerA)
    ).toThrow(/another workspace/i);
  });
});
