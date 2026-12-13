"use client";

import { Lock, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";

export function PermissionsSummary({
  templateId,
}: {
  templateId: string | null;
}) {
  return (
    <section
      id="section-permissions"
      data-animate-item
      aria-labelledby="heading-permissions"
      className="scroll-mt-24 flex flex-col gap-4 border-t border-border py-8"
    >
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2
            id="heading-permissions"
            className="text-base font-semibold text-foreground"
          >
            Permissions &amp; Safety Policy
          </h2>
          <Badge variant="outline" className="text-xs">
            <Lock className="size-3" aria-hidden="true" />
            <span>Server-enforced</span>
          </Badge>
        </div>
        <p className="max-w-[70ch] text-sm text-muted-foreground">
          Non-negotiable execution boundaries enforced by the Safety Kernel and PostgreSQL ownership checks.
        </p>
      </div>
      <div>
        <dl className="divide-y divide-border rounded-lg border border-border bg-card text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
            <dt className="text-xs font-medium text-muted-foreground">Destructive actions</dt>
            <dd className="flex items-center gap-1.5 font-medium text-foreground">
              <ShieldCheck className="size-4 text-success" aria-hidden="true" />
              <span>Disabled by default (approval-gated)</span>
            </dd>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
            <dt className="text-xs font-medium text-muted-foreground">Workspace ownership</dt>
            <dd className="font-medium text-foreground">
              Scoped strictly to signed demo session cookie
            </dd>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
            <dt className="text-xs font-medium text-muted-foreground">Verification bypass</dt>
            <dd className="font-medium text-foreground">
              Blocked (Evidence Ledger required before finish)
            </dd>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
            <dt className="text-xs font-medium text-muted-foreground">Run definition snapshot</dt>
            <dd className="font-medium text-foreground">
              Frozen immutably at run start
            </dd>
          </div>
          {templateId ? (
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
              <dt className="text-xs font-medium text-muted-foreground">Template association</dt>
              <dd className="font-mono text-xs text-primary-text">
                {templateId}
              </dd>
            </div>
          ) : null}
        </dl>
      </div>
    </section>
  );
}
