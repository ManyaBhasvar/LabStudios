"use client";

import { AlertTriangle, FileSpreadsheet, FileText, Lock } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  getOutputCompatibilityError,
  type StudioOutputFormat,
  type StudioToolId,
} from "@/lib/agents/configuration-schema";
import { cn } from "@/lib/utils";

const OUTPUT_OPTIONS: readonly {
  id: StudioOutputFormat;
  label: string;
  extension: string;
  requiredTool: StudioToolId;
  description: string;
  icon: typeof FileSpreadsheet;
}[] = [
  {
    id: "spreadsheet",
    label: "Excel Workbook",
    extension: ".xlsx",
    requiredTool: "generate_spreadsheet",
    description:
      "Multi-sheet structured Excel workbook generated through ExcelJS and stored privately.",
    icon: FileSpreadsheet,
  },
  {
    id: "markdown",
    label: "Markdown Report",
    extension: ".md",
    requiredTool: "generate_report",
    description:
      "Structured Markdown synthesis document with evidence citations and downloadable artifact.",
    icon: FileText,
  },
];

export function OutputConfiguration({
  outputFormat,
  enabledTools,
  onOutputFormatChange,
  onEnableRequiredTool,
  isScholarshipTemplate,
  errors,
}: {
  outputFormat: StudioOutputFormat;
  enabledTools: readonly StudioToolId[];
  onOutputFormatChange: (format: StudioOutputFormat) => void;
  onEnableRequiredTool: (toolId: StudioToolId) => void;
  isScholarshipTemplate: boolean;
  errors?: string[];
}) {
  const compatibilityError = getOutputCompatibilityError(
    outputFormat,
    enabledTools
  );
  const hasServerOrSubmitError = Boolean(errors && errors.length > 0);

  return (
    <section
      id="section-output"
      data-animate-item
      aria-labelledby="heading-output"
      className="scroll-mt-24 flex flex-col gap-4 border-t border-border py-8"
    >
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2
            id="heading-output"
            className="text-base font-semibold text-foreground"
          >
            Output
          </h2>
          {isScholarshipTemplate ? (
            <Badge variant="outline" className="text-xs">
              <Lock className="size-3" aria-hidden="true" />
              <span>Workbook locked by template</span>
            </Badge>
          ) : null}
        </div>
        <p className="max-w-[70ch] text-sm text-muted-foreground">
          Choose the final deliverable format this agent must produce before completion verification passes.
        </p>
      </div>
      <div className="flex flex-col gap-4">
        <div
          role="radiogroup"
          aria-label="Expected output format"
          className="grid gap-3 sm:grid-cols-2"
        >
          {OUTPUT_OPTIONS.map((option) => {
            const Icon = option.icon;
            const isSelected = outputFormat === option.id;
            const isLockedOut =
              isScholarshipTemplate && option.id !== "spreadsheet";

            return (
              <button
                key={option.id}
                type="button"
                role="radio"
                aria-checked={isSelected}
                disabled={isLockedOut}
                onClick={() => {
                  if (!isLockedOut) {
                    onOutputFormatChange(option.id);
                  }
                }}
                className={cn(
                  "flex flex-col gap-2 rounded-lg border p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  isSelected
                    ? "border-primary/60 bg-primary/10"
                    : "border-border bg-card hover:bg-muted/50",
                  isLockedOut && "cursor-not-allowed opacity-50"
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Icon
                      className={cn(
                        "size-4",
                        isSelected ? "text-primary-text" : "text-muted-foreground"
                      )}
                      aria-hidden="true"
                    />
                    <span className="text-sm font-medium text-foreground">
                      {option.label}
                    </span>
                  </div>
                  <Badge variant="secondary" className="font-mono text-xs">
                    {option.extension}
                  </Badge>
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {option.description}
                </p>
                <p className="text-xs text-muted-foreground">
                  Requires tool:{" "}
                  <span className="font-mono text-foreground">
                    {option.requiredTool}
                  </span>
                </p>
              </button>
            );
          })}
        </div>

        {compatibilityError ? (
          <Alert variant="destructive">
            <AlertTriangle className="size-4" aria-hidden="true" />
            <AlertTitle>Output format and tool mismatch</AlertTitle>
            <AlertDescription className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <span>{compatibilityError.message}</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  onEnableRequiredTool(compatibilityError.requiredTool)
                }
                className="shrink-0"
              >
                Enable {compatibilityError.requiredTool}
              </Button>
            </AlertDescription>
          </Alert>
        ) : null}

        {hasServerOrSubmitError && !compatibilityError ? (
          <p role="alert" className="text-xs text-destructive">
            {errors![0]}
          </p>
        ) : null}
      </div>
    </section>
  );
}
