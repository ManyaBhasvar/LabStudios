"use client";

import { Lock, ShieldAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import {
  SCHOLARSHIP_MANDATORY_TOOLS,
  type StudioToolDescriptor,
  type StudioToolId,
} from "@/lib/agents/configuration-schema";
import { cn } from "@/lib/utils";

const RISK_STYLES: Record<StudioToolDescriptor["riskLevel"], string> = {
  read: "border-border bg-muted/60 text-muted-foreground",
  write: "border-info/30 bg-info/12 text-info",
  destructive: "border-destructive/30 bg-destructive/15 text-destructive",
};

export function ToolSelector({
  tools,
  enabledTools,
  onToggleTool,
  isScholarshipTemplate,
  errors,
}: {
  tools: StudioToolDescriptor[];
  enabledTools: StudioToolId[];
  onToggleTool: (toolId: StudioToolId, enabled: boolean) => void;
  isScholarshipTemplate: boolean;
  errors?: string[];
}) {
  const hasError = Boolean(errors && errors.length > 0);

  return (
    <section
      id="section-tools"
      data-animate-item
      aria-labelledby="heading-tools"
      className="scroll-mt-24 flex flex-col gap-4 border-t border-border py-8"
    >
      <div className="flex flex-col gap-1">
        <h2
          id="heading-tools"
          className="text-base font-semibold text-foreground"
        >
          Tools
        </h2>
        <p className="max-w-[70ch] text-sm text-muted-foreground">
          Select registered tools this agent is authorized to invoke through the Secure Tool Gateway.
        </p>
      </div>
      <div className="flex flex-col gap-3">
        <div className="divide-y divide-border rounded-lg border border-border bg-card">
          {tools.map((tool) => {
            const isChecked = enabledTools.includes(tool.id);
            const isLockedRequired =
              isScholarshipTemplate &&
              SCHOLARSHIP_MANDATORY_TOOLS.includes(tool.id);
            const isLockedBlocked =
              isScholarshipTemplate && tool.id === "delete_artifact";
            const isDisabled = isLockedRequired || isLockedBlocked;
            const inputId = `tool-${tool.id}`;

            return (
              <div
                key={tool.id}
                className={cn(
                  "flex items-start gap-3 p-4 transition-colors",
                  isChecked && "bg-primary/5"
                )}
              >
                <Checkbox
                  id={inputId}
                  checked={isChecked}
                  disabled={isDisabled}
                  onCheckedChange={(checked) => {
                    if (!isDisabled) {
                      onToggleTool(tool.id, Boolean(checked));
                    }
                  }}
                  aria-describedby={`${inputId}-desc`}
                  className="mt-0.5"
                />
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label
                      htmlFor={inputId}
                      className={cn(
                        "cursor-pointer text-sm font-medium text-foreground",
                        isDisabled && "cursor-not-allowed"
                      )}
                    >
                      {tool.name}{" "}
                      <span className="font-mono text-xs text-muted-foreground">
                        ({tool.id})
                      </span>
                    </label>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge
                        variant="outline"
                        className={cn("capitalize", RISK_STYLES[tool.riskLevel])}
                      >
                        {tool.riskLevel}
                      </Badge>
                      {tool.requiresApproval ? (
                        <Badge
                          variant="outline"
                          className="border-warning/35 bg-warning/12 text-warning"
                        >
                          <ShieldAlert className="size-3" aria-hidden="true" />
                          <span>Approval-gated</span>
                        </Badge>
                      ) : null}
                      {isLockedRequired ? (
                        <Badge variant="outline" className="text-xs">
                          <Lock className="size-3" aria-hidden="true" />
                          <span>Template required</span>
                        </Badge>
                      ) : null}
                    </div>
                  </div>
                  <p
                    id={`${inputId}-desc`}
                    className="text-xs leading-relaxed text-muted-foreground"
                  >
                    {tool.purpose}
                  </p>
                </div>
              </div>
            );
          })}
        </div>

        {hasError ? (
          <p role="alert" className="text-xs text-destructive">
            {errors![0]}
          </p>
        ) : (
          <p className="text-xs text-muted-foreground">
            Agents cannot elevate permissions or enable unregistered tools during execution.
          </p>
        )}
      </div>
    </section>
  );
}
