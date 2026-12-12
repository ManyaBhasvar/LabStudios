import "server-only";
import { z } from "zod";
import { DatabaseError } from "@/lib/database/errors";

const uuidSchema = z.string().uuid();

export function assertValidOwnerId(ownerId: string): string {
  const parsed = uuidSchema.safeParse(ownerId);
  if (!parsed.success) {
    throw new DatabaseError(
      "FORBIDDEN_OWNERSHIP",
      "A valid authenticated workspace owner ID is required.",
      403
    );
  }
  return parsed.data;
}

export function assertRecordOwnership<T extends { owner_id: string }>(
  record: T | null,
  ownerId: string
): T {
  const validOwnerId = assertValidOwnerId(ownerId);
  if (!record) {
    throw new DatabaseError("NOT_FOUND", "Requested record was not found.", 404);
  }
  if (record.owner_id !== validOwnerId) {
    throw new DatabaseError(
      "FORBIDDEN_OWNERSHIP",
      "Access denied: record belongs to another workspace.",
      403
    );
  }
  return record;
}
