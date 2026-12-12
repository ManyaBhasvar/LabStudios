export type DatabaseErrorCode =
  | "CONFIGURATION_ERROR"
  | "NOT_FOUND"
  | "CONFLICT"
  | "CONSTRAINT_VIOLATION"
  | "FORBIDDEN_OWNERSHIP"
  | "CONNECTION_FAILED"
  | "TIMEOUT"
  | "UNKNOWN_DATABASE_ERROR";

export class DatabaseError extends Error {
  readonly code: DatabaseErrorCode;
  readonly statusCode: number;

  constructor(
    code: DatabaseErrorCode,
    message: string,
    statusCode: number = 500
  ) {
    super(message);
    this.name = "DatabaseError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

interface PostgresLikeError {
  code?: string;
  message?: string;
  status?: number;
}

const PG_ERROR_MAP: Record<
  string,
  { code: DatabaseErrorCode; message: string; statusCode: number }
> = {
  "23505": {
    code: "CONFLICT",
    message: "A conflicting record with the same unique key already exists.",
    statusCode: 409,
  },
  "23503": {
    code: "CONSTRAINT_VIOLATION",
    message: "Referenced record does not exist or violates ownership consistency.",
    statusCode: 400,
  },
  "23514": {
    code: "CONSTRAINT_VIOLATION",
    message: "Record violates a database check constraint.",
    statusCode: 400,
  },
  "22P02": {
    code: "CONSTRAINT_VIOLATION",
    message: "Invalid identifier or value syntax.",
    statusCode: 400,
  },
  "42501": {
    code: "FORBIDDEN_OWNERSHIP",
    message: "Database access denied by security policy.",
    statusCode: 403,
  },
  PGRST116: {
    code: "NOT_FOUND",
    message: "Requested record was not found.",
    statusCode: 404,
  },
};

export function sanitizeDatabaseError(error: unknown): DatabaseError {
  if (error instanceof DatabaseError) {
    return error;
  }

  if (typeof error === "object" && error !== null) {
    const pgErr = error as PostgresLikeError;
    if (pgErr.code && pgErr.code in PG_ERROR_MAP) {
      const mapped = PG_ERROR_MAP[pgErr.code];
      return new DatabaseError(mapped.code, mapped.message, mapped.statusCode);
    }

    if (
      typeof pgErr.message === "string" &&
      /timeout|timed out|abort/i.test(pgErr.message)
    ) {
      return new DatabaseError(
        "TIMEOUT",
        "Database request timed out.",
        504
      );
    }

    if (
      typeof pgErr.message === "string" &&
      /fetch failed|econnrefused|enotfound|network/i.test(pgErr.message)
    ) {
      return new DatabaseError(
        "CONNECTION_FAILED",
        "Unable to connect to the database service.",
        503
      );
    }
  }

  return new DatabaseError(
    "UNKNOWN_DATABASE_ERROR",
    "An unexpected database error occurred.",
    500
  );
}
