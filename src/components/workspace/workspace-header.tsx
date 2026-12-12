"use client";

import Link from "next/link";
import {
  FileSpreadsheet,
  FileText,
  History,
  Pencil,
  Plus,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import type { WorkspaceAgentContext } from "@/lib/runs/schemas";

export function WorkspaceHeader({
  agent,
  runsCount,
  hasSelectedRun,
  onNewRun,
  onOpenMobileRuns,
}: {
  agent: WorkspaceAgentContext;
  runsCount: number;
  hasSelectedRun: boolean;
  onNewRun: () => void;
  onOpenMobileRuns: () => void;
}) {
  const OutputIcon =
    agent.outputFormat === "spreadsheet" ? FileSpreadsheet : FileText;

  return (
    <div className="flex flex-col gap-4 border-b border-border pb-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="truncate text-2xl font-semibold tracking-tight text-foreground">
            {agent.name}
          </h1>
          <Badge variant="secondary" className="font-mono text-xs">
            v{agent.definitionVersion}
          </Badge>
          {agent.templateId ? (
            <Badge
              variant="outline"
              className="border-primary/45 bg-primary/15 text-primary-text"
            >
              {agent.templateId}
            </Badge>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5 text-foreground">
            <OutputIcon className="size-3.5 text-primary-text" aria-hidden="true" />
            <span>
              {agent.outputFormat === "spreadsheet"
                ? "Excel Workbook (.xlsx)"
                : "Markdown Report (.md)"}
            </span>
          </span>
          <span className="font-mono">{agent.modelId}</span>
          <span>
            {agent.enabledTools.length}{" "}
            {agent.enabledTools.length === 1 ? "tool" : "tools"}
          </span>
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onOpenMobileRuns}
          className="xl:hidden"
        >
          <History data-icon="inline-start" aria-hidden="true" />
          <span>Runs ({runsCount})</span>
        </Button>

        {hasSelectedRun ? (
          <Button
            type="button"
            variant="default"
            size="sm"
            onClick={onNewRun}
          >
            <Plus data-icon="inline-start" aria-hidden="true" />
            <span>New Run</span>
          </Button>
        ) : null}

        <Link
          href={`/studio/${agent.id}`}
          className={buttonVariants({ variant: "outline", size: "sm" })}
        >
          <Pencil data-icon="inline-start" aria-hidden="true" />
          <span>Edit in Studio</span>
        </Link>
      </div>
    </div>
  );
}
