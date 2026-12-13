"use client";

import { CheckCircle2, Clock, ShieldAlert, Trash2, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { VerificationStatus } from "@/core/verification/schemas";
import type { ArtifactStatus } from "@/types/artifact";

export function ArtifactAvailabilityBadge({
  status,
}: {
  status: ArtifactStatus;
}) {
  if (status === "ready") {
    return (
      <Badge
        variant="outline"
        className="border-success/35 bg-success/12 text-success gap-1"
      >
        <CheckCircle2 className="size-3" aria-hidden="true" />
        <span>Available</span>
      </Badge>
    );
  }

  if (status === "deleted") {
    return (
      <Badge
        variant="outline"
        className="border-border bg-muted text-muted-foreground gap-1"
      >
        <Trash2 className="size-3" aria-hidden="true" />
        <span>Deleted</span>
      </Badge>
    );
  }

  if (status === "failed") {
    return (
      <Badge
        variant="outline"
        className="border-destructive/40 bg-destructive/12 text-destructive gap-1"
      >
        <XCircle className="size-3" aria-hidden="true" />
        <span>Failed</span>
      </Badge>
    );
  }

  return (
    <Badge
      variant="outline"
      className="border-warning/40 bg-warning/12 text-warning gap-1"
    >
      <Clock className="size-3" aria-hidden="true" />
      <span>Pending</span>
    </Badge>
  );
}

export function ArtifactVerificationBadge({
  verification,
}: {
  verification?: {
    status: VerificationStatus;
    structuralValid: boolean;
    formulaInjectionSafe: boolean;
    rowCount: number | null;
  } | null;
}) {
  if (!verification) {
    return null;
  }

  if (
    verification.status === "verified" &&
    verification.structuralValid &&
    verification.formulaInjectionSafe
  ) {
    return (
      <Badge
        variant="outline"
        className="border-info/40 bg-info/12 text-info gap-1"
      >
        <CheckCircle2 className="size-3" aria-hidden="true" />
        <span>Structure Verified</span>
      </Badge>
    );
  }

  return (
    <Badge
      variant="outline"
      className="border-warning/40 bg-warning/12 text-warning gap-1"
    >
      <ShieldAlert className="size-3" aria-hidden="true" />
      <span>Review Verification</span>
    </Badge>
  );
}
