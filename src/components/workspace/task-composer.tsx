"use client";

import { useState } from "react";
import { Loader2, Play, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  MAX_OBJECTIVE_CHARS,
  MIN_OBJECTIVE_CHARS,
} from "@/lib/runs/schemas";
import type { WorkspaceAgentContext } from "@/lib/runs/schemas";
import { SCHOLARSHIP_DISCOVERY_TEMPLATE_ID } from "@/templates/scholarship-discovery/template";

const SCHOLARSHIP_SUGGESTION =
  "Find two to three suitable scholarships for my current academic profile. Prioritize opportunities with verified eligibility and current application information, and generate a comparison workbook.";

const GENERIC_SUGGESTION =
  "Find and compare two beginner-friendly JavaScript courses using reliable sources and generate the configured deliverable.";

export function TaskComposer({
  agent,
  isStarting,
  errorMessage,
  onStartRun,
}: {
  agent: WorkspaceAgentContext;
  isStarting: boolean;
  errorMessage: string | null;
  onStartRun: (objective: string, clientSubmissionId: string) => Promise<void>;
}) {
  const [objective, setObjective] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);
  const [clientSubmissionId, setClientSubmissionId] = useState(() =>
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : "00000000-0000-4000-8000-000000000001"
  );

  const isScholarship = agent.templateId === SCHOLARSHIP_DISCOVERY_TEMPLATE_ID;
  const starterText = isScholarship
    ? SCHOLARSHIP_SUGGESTION
    : GENERIC_SUGGESTION;

  async function handleSubmit(event?: React.FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (isStarting) return;

    const trimmed = objective.trim();
    if (trimmed.length < MIN_OBJECTIVE_CHARS) {
      setValidationError(
        `Enter a clear task objective (at least ${MIN_OBJECTIVE_CHARS} characters).`
      );
      return;
    }
    if (trimmed.length > MAX_OBJECTIVE_CHARS) {
      setValidationError(
        `Task objective must be at most ${MAX_OBJECTIVE_CHARS} characters.`
      );
      return;
    }

    setValidationError(null);
    await onStartRun(trimmed, clientSubmissionId);
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      setClientSubmissionId(crypto.randomUUID());
    }
  }

  const activeError = validationError ?? errorMessage;

  return (
    <Card className="border border-border bg-card ring-0">
      <CardHeader className="border-b border-border pb-4">
        <CardTitle>
          <h2 className="text-base font-semibold text-foreground">
            Run Task in Dynamic Harness
          </h2>
        </CardTitle>
        <CardDescription className="max-w-[65ch] text-sm text-muted-foreground">
          Submit a natural-language objective. The harness automatically plans steps, selects authorized capabilities, checkpoints progress, and verifies outputs.
        </CardDescription>
      </CardHeader>

      <form noValidate onSubmit={handleSubmit}>
        <CardContent className="flex flex-col gap-4 pt-5">
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="workspace-objective">
                Task Objective <span className="text-destructive">*</span>
              </Label>
              <span className="font-mono text-xs text-muted-foreground tabular-nums">
                {objective.length.toLocaleString("en-US")} /{" "}
                {MAX_OBJECTIVE_CHARS.toLocaleString("en-US")}
              </span>
            </div>

            <Textarea
              id="workspace-objective"
              rows={5}
              value={objective}
              maxLength={MAX_OBJECTIVE_CHARS}
              placeholder={
                isScholarship
                  ? "Describe the scholarships to search, eligibility verification focus, and comparison criteria..."
                  : "Describe the research goal, verification requirements, and expected deliverable..."
              }
              onChange={(e) => {
                setObjective(e.target.value);
                if (validationError) setValidationError(null);
              }}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                  e.preventDefault();
                  void handleSubmit();
                }
              }}
              aria-invalid={Boolean(activeError)}
              aria-describedby={
                activeError
                  ? "workspace-objective-error"
                  : "workspace-objective-help"
              }
            />

            {activeError ? (
              <p
                id="workspace-objective-error"
                role="alert"
                className="text-xs text-destructive"
              >
                {activeError}
              </p>
            ) : (
              <p
                id="workspace-objective-help"
                className="text-xs text-muted-foreground"
              >
                Configured deliverable:{" "}
                <span className="font-medium text-foreground">
                  {agent.outputFormat === "spreadsheet"
                    ? "Verified Excel Workbook (.xlsx)"
                    : "Verified Markdown Report (.md)"}
                </span>
                . Press Ctrl+Enter or Cmd+Enter to run.
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
            <span className="text-xs text-muted-foreground">
              Starter example:
            </span>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={isStarting}
              onClick={() => {
                setObjective(starterText);
                setValidationError(null);
              }}
            >
              <SlidersHorizontal
                data-icon="inline-start"
                className="text-primary-text"
                aria-hidden="true"
              />
              <span>
                {isScholarship
                  ? "Use Scholarship Research Example"
                  : "Use Course Comparison Example"}
              </span>
            </Button>
          </div>
        </CardContent>

        <CardFooter className="flex-wrap items-center justify-between gap-3 border-t border-border bg-muted/30">
          <span className="text-xs text-muted-foreground">
            Uses saved agent snapshot v{agent.definitionVersion}
          </span>
          <Button type="submit" disabled={isStarting}>
            {isStarting ? (
              <>
                <Loader2
                  className="animate-spin"
                  data-icon="inline-start"
                  aria-hidden="true"
                />
                <span>Starting Run...</span>
              </>
            ) : (
              <>
                <Play data-icon="inline-start" aria-hidden="true" />
                <span>Run Task</span>
              </>
            )}
          </Button>
        </CardFooter>
      </form>
    </Card>
  );
}
