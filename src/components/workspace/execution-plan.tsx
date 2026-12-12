"use client";

import {
  AlertTriangle,
  CheckCircle2,
  Circle,
  GitBranch,
  XCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { WorkspacePlanStepView } from "@/lib/runs/schemas";
import { cn } from "@/lib/utils";

function StepIcon({ status }: { status: WorkspacePlanStepView["status"] }) {
  switch (status) {
    case "completed":
      return (
        <CheckCircle2
          className="mt-0.5 size-4 shrink-0 text-success"
          aria-hidden="true"
        />
      );
    case "blocked":
      return (
        <AlertTriangle
          className="mt-0.5 size-4 shrink-0 text-warning"
          aria-hidden="true"
        />
      );
    case "failed":
      return (
        <XCircle
          className="mt-0.5 size-4 shrink-0 text-destructive"
          aria-hidden="true"
        />
      );
    case "pending":
    default:
      return (
        <Circle
          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
          aria-hidden="true"
        />
      );
  }
}

export function ExecutionPlan({
  plan,
  currentStage,
  isTerminal = false,
}: {
  plan: {
    objective: string;
    steps: WorkspacePlanStepView[];
    revised: boolean;
    revisionReason: string | null;
  } | null;
  currentStage: string;
  isTerminal?: boolean;
}) {
  if (!plan) {
    return (
      <section
        aria-label="Automatic execution plan"
        className="rounded-lg border border-border bg-card p-4"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-foreground">
            Execution Plan
          </h2>
          <Badge variant="outline" className="font-mono text-xs">
            Stage: {currentStage}
          </Badge>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          {isTerminal
            ? "No step plan checkpoint was recorded for this run."
            : "Automatic task analysis and execution plan will appear once the initial planning advance commits."}
        </p>
      </section>
    );
  }

  const completedCount = plan.steps.filter(
    (s) => s.status === "completed"
  ).length;

  return (
    <section
      aria-label="Automatic execution plan"
      className="flex flex-col rounded-lg border border-border bg-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-semibold text-foreground">
            Execution Plan
          </h2>
          {plan.revised ? (
            <Badge
              variant="outline"
              className="border-warning/35 bg-warning/10 text-warning"
            >
              <GitBranch className="size-3" aria-hidden="true" />
              <span>Revised</span>
            </Badge>
          ) : null}
        </div>
        <span className="font-mono text-xs text-muted-foreground tabular-nums">
          {completedCount} / {plan.steps.length} steps matched
        </span>
      </div>

      {plan.revised && plan.revisionReason ? (
        <div className="border-b border-border bg-warning/8 px-4 py-2.5 text-xs text-muted-foreground">
          <strong className="font-medium text-foreground">Plan revised:</strong>{" "}
          {plan.revisionReason}
        </div>
      ) : null}

      <ol className="divide-y divide-border">
        {plan.steps.map((step, index) => (
          <li
            key={`${step.id}-${index}`}
            className="flex items-start gap-3 px-4 py-3 text-xs"
          >
            <StepIcon status={step.status} />
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span
                  className={cn(
                    "font-medium",
                    step.status === "completed"
                      ? "text-muted-foreground line-through decoration-muted-foreground/50"
                      : "text-foreground"
                  )}
                >
                  {step.title}
                </span>
                <Badge variant="outline" className="font-mono text-xs capitalize">
                  {step.status}
                </Badge>
              </div>

              {step.expectedTools.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  {step.expectedTools.map((toolId) => (
                    <Badge
                      key={toolId}
                      variant="secondary"
                      className="font-mono text-xs"
                    >
                      {toolId}
                    </Badge>
                  ))}
                </div>
              ) : null}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
