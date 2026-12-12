"use client";

import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Play,
  RotateCcw,
  Save,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  getOutputCompatibilityError,
  type StudioOutputFormat,
  type StudioSkillId,
  type StudioToolId,
} from "@/lib/agents/configuration-schema";

export function AgentSummary({
  mode,
  name,
  templateId,
  definitionVersion,
  modelId,
  outputFormat,
  enabledTools,
  enabledSkills,
  successCriteriaCount,
  hasStructuredStudentProfile,
  isDirty,
  isSaving,
  onReset,
  onCancel,
  onOpenWorkspace,
}: {
  mode: "create" | "edit";
  name: string;
  templateId: string | null;
  definitionVersion: number | null;
  modelId: string;
  outputFormat: StudioOutputFormat;
  enabledTools: readonly StudioToolId[];
  enabledSkills: readonly StudioSkillId[];
  successCriteriaCount: number;
  hasStructuredStudentProfile: boolean;
  isDirty: boolean;
  isSaving: boolean;
  onReset: () => void;
  onCancel: () => void;
  onOpenWorkspace?: () => void;
}) {
  const compatibilityError = getOutputCompatibilityError(
    outputFormat,
    enabledTools
  );
  const hasName = name.trim().length > 0;
  const readyToSave = hasName && compatibilityError === null;

  return (
    <aside aria-label="Live configuration summary" className="lg:sticky lg:top-20">
      <Card
        data-animate-item
        className="border border-border bg-card ring-0"
      >
        <CardHeader className="border-b border-border pb-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-base font-semibold text-foreground">
              Configuration Summary
            </CardTitle>
            {mode === "edit" && definitionVersion !== null ? (
              <Badge variant="secondary" className="font-mono text-xs">
                v{definitionVersion}
              </Badge>
            ) : (
              <Badge variant="outline" className="text-xs">
                Draft
              </Badge>
            )}
          </div>
          <CardDescription className="text-xs text-muted-foreground">
            Derived directly from your active form selections.
          </CardDescription>
        </CardHeader>

        <CardContent className="flex flex-col gap-4 pt-5 text-xs">
          <div className="flex flex-col gap-1">
            <span className="text-muted-foreground">Agent Name</span>
            <span className="text-sm font-medium text-foreground">
              {hasName ? name.trim() : "Untitled Agent"}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {templateId ? (
              <Badge
                variant="outline"
                className="border-primary/45 bg-primary/15 text-primary-text"
              >
                Template: {templateId}
              </Badge>
            ) : (
              <Badge variant="outline">Custom Agent</Badge>
            )}
            <Badge variant="secondary" className="font-mono text-xs">
              {outputFormat === "spreadsheet" ? ".xlsx Workbook" : ".md Report"}
            </Badge>
          </div>

          <dl className="divide-y divide-border border-y border-border">
            <div className="flex items-center justify-between gap-2 p-2.5">
              <dt className="text-muted-foreground">Model</dt>
              <dd className="font-mono text-foreground">{modelId}</dd>
            </div>
            <div className="flex items-center justify-between gap-2 p-2.5">
              <dt className="text-muted-foreground">Authorized tools</dt>
              <dd className="font-mono text-foreground">
                {enabledTools.length}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2 p-2.5">
              <dt className="text-muted-foreground">Trusted skills</dt>
              <dd className="font-mono text-foreground">
                {enabledSkills.length}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2 p-2.5">
              <dt className="text-muted-foreground">Success criteria</dt>
              <dd className="font-mono text-foreground">
                {successCriteriaCount}
              </dd>
            </div>
            {hasStructuredStudentProfile ? (
              <div className="flex items-center justify-between gap-2 p-2.5">
                <dt className="text-muted-foreground">Student profile</dt>
                <dd className="text-success">Attached</dd>
              </div>
            ) : null}
          </dl>

          <div className="flex flex-col gap-2">
            <p className="font-medium text-foreground">Readiness checks</p>
            <ul className="flex flex-col gap-1.5 text-muted-foreground">
              <li className="flex items-center gap-2">
                {hasName ? (
                  <CheckCircle2
                    className="size-3.5 shrink-0 text-success"
                    aria-hidden="true"
                  />
                ) : (
                  <AlertCircle
                    className="size-3.5 shrink-0 text-warning"
                    aria-hidden="true"
                  />
                )}
                <span>Agent name provided</span>
              </li>
              <li className="flex items-center gap-2">
                {compatibilityError === null ? (
                  <CheckCircle2
                    className="size-3.5 shrink-0 text-success"
                    aria-hidden="true"
                  />
                ) : (
                  <AlertCircle
                    className="size-3.5 shrink-0 text-destructive"
                    aria-hidden="true"
                  />
                )}
                <span>Output format matches enabled tool</span>
              </li>
              <li className="flex items-center gap-2">
                <CheckCircle2
                  className="size-3.5 shrink-0 text-success"
                  aria-hidden="true"
                />
                <span>Safe resource caps &amp; ownership scoped</span>
              </li>
            </ul>
          </div>
        </CardContent>

        <CardFooter className="flex flex-col gap-2.5 border-t border-border bg-transparent pt-4">
          <Button
            type="submit"
            disabled={isSaving}
            className="w-full"
          >
            {isSaving ? (
              <>
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                <span>
                  {mode === "create" ? "Creating Agent..." : "Saving Changes..."}
                </span>
              </>
            ) : (
              <>
                <Save className="size-4" aria-hidden="true" />
                <span>{mode === "create" ? "Create Agent" : "Save Agent"}</span>
              </>
            )}
          </Button>

            {mode === "edit" && onOpenWorkspace ? (
              <Button
                type="button"
                variant="secondary"
                disabled={isSaving}
                onClick={onOpenWorkspace}
                className="w-full"
              >
                <Play className="size-4" aria-hidden="true" />
                <span>Open Workspace</span>
              </Button>
            ) : null}

            <div className="flex w-full items-center gap-2">
            {isDirty ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isSaving}
                onClick={onReset}
                className="flex-1"
              >
                <RotateCcw className="size-3.5" aria-hidden="true" />
                <span>Reset</span>
              </Button>
            ) : null}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={isSaving}
              onClick={onCancel}
              className="flex-1"
            >
              Back to My Agents
            </Button>
          </div>

          <p className="text-center text-xs text-muted-foreground">
            {isDirty
              ? "Unsaved edits pending"
              : readyToSave
                ? mode === "edit"
                  ? "All changes saved"
                  : "Ready to create"
                : "Resolve highlighted checks before saving"}
          </p>
        </CardFooter>
      </Card>
    </aside>
  );
}
