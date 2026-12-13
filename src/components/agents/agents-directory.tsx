"use client";

import { useState } from "react";
import Link from "next/link";
import {
  FileSpreadsheet,
  FileText,
  LayoutGrid,
  List,
  Pencil,
  Play,
  Search,
  Wrench,
} from "lucide-react";
import { MotionStaggerGroup } from "@/components/shared/motion-scope";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  formatOutputFormatLabel,
  formatRelativeOrShortDate,
  type DashboardAgentSummary,
} from "@/lib/dashboard/formatters";
import { cn } from "@/lib/utils";

export function AgentsDirectory({
  agents,
}: {
  agents: readonly DashboardAgentSummary[];
}) {
  const [query, setQuery] = useState("");
  const [viewMode, setViewMode] = useState<"table" | "grid">("table");

  const normalizedQuery = query.trim().toLowerCase();
  const filtered = normalizedQuery
    ? agents.filter(
        (agent) =>
          agent.name.toLowerCase().includes(normalizedQuery) ||
          agent.description.toLowerCase().includes(normalizedQuery) ||
          (agent.templateId ?? "").toLowerCase().includes(normalizedQuery)
      )
    : agents;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex h-8 w-full items-center gap-2 rounded-md border border-border bg-card px-2.5 focus-within:border-ring focus-within:ring-1 focus-within:ring-ring sm:w-72">
          <Search
            className="size-4 shrink-0 text-muted-foreground"
            strokeWidth={1.5}
            aria-hidden="true"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Filter agents"
            placeholder="Filter agents"
            className="w-full border-0 bg-transparent p-0 text-[13px] text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-0"
          />
        </div>

        <div className="flex items-center gap-3">
          <span className="text-xs text-muted-foreground tabular-nums">
            {filtered.length} of {agents.length}{" "}
            {agents.length === 1 ? "agent" : "agents"}
          </span>

          <div
            role="group"
            aria-label="Layout view"
            className="inline-flex items-center gap-1 rounded-md border border-border bg-card p-0.5"
          >
            <button
              type="button"
              onClick={() => setViewMode("table")}
              aria-pressed={viewMode === "table"}
              aria-label="Table view"
              className={cn(
                "inline-flex size-7 items-center justify-center rounded-sm transition-colors duration-[var(--duration-state)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                viewMode === "table"
                  ? "bg-accent text-accent-foreground"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <List className="size-4" strokeWidth={1.5} aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode("grid")}
              aria-pressed={viewMode === "grid"}
              aria-label="Grid view"
              className={cn(
                "inline-flex size-7 items-center justify-center rounded-sm transition-colors duration-[var(--duration-state)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                viewMode === "grid"
                  ? "bg-accent text-accent-foreground"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <LayoutGrid className="size-4" strokeWidth={1.5} aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-lg border border-border bg-card px-6 py-10 text-center">
          <p className="text-sm font-medium text-foreground">
            No matching agents found
          </p>
          <p className="text-xs text-muted-foreground">
            No saved workspace agents match &ldquo;{query.trim()}&rdquo;.
          </p>
          <button
            type="button"
            onClick={() => setQuery("")}
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            Clear filter
          </button>
        </div>
      ) : viewMode === "table" ? (
        <MotionStaggerGroup className="w-full overflow-x-auto rounded-lg border border-border bg-card">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-border bg-secondary">
                <th
                  scope="col"
                  className="px-3 py-2 text-xs font-medium text-muted-foreground"
                >
                  Agent
                </th>
                <th
                  scope="col"
                  className="hidden px-3 py-2 text-xs font-medium text-muted-foreground md:table-cell"
                >
                  Output
                </th>
                <th
                  scope="col"
                  className="hidden px-3 py-2 text-right text-xs font-medium text-muted-foreground sm:table-cell"
                >
                  Tools
                </th>
                <th
                  scope="col"
                  className="hidden px-3 py-2 text-right text-xs font-medium text-muted-foreground lg:table-cell"
                >
                  Updated
                </th>
                <th
                  scope="col"
                  className="px-3 py-2 text-right text-xs font-medium text-muted-foreground"
                >
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filtered.map((agent) => {
                const OutputIcon =
                  agent.outputFormat === "spreadsheet" ? FileSpreadsheet : FileText;
                return (
                  <tr
                    key={agent.id}
                    data-animate-item
                    className="transition-colors duration-[var(--duration-state)] hover:bg-secondary/60"
                  >
                    <td className="px-3 py-2.5 align-middle">
                      <div className="flex min-w-0 flex-col gap-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <Link
                            href={`/studio/${agent.id}`}
                            className="text-[13px] font-medium text-foreground underline-offset-4 hover:text-primary-text hover:underline"
                          >
                            {agent.name}
                          </Link>
                          <span className="font-mono text-xs text-muted-foreground tabular-nums">
                            v{agent.definitionVersion}
                          </span>
                          {agent.templateId ? (
                            <Badge variant="outline" className="font-mono text-[11px]">
                              {agent.templateId}
                            </Badge>
                          ) : null}
                        </div>
                        <p className="line-clamp-1 max-w-xl text-xs text-muted-foreground">
                          {agent.description || "Custom agent definition."}
                        </p>
                      </div>
                    </td>
                    <td className="hidden px-3 py-2.5 align-middle text-[13px] text-muted-foreground md:table-cell">
                      <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                        <OutputIcon className="size-3.5 text-primary-text" aria-hidden="true" />
                        <span>{formatOutputFormatLabel(agent.outputFormat)}</span>
                      </span>
                    </td>
                    <td className="hidden px-3 py-2.5 text-right align-middle text-[13px] text-muted-foreground tabular-nums whitespace-nowrap sm:table-cell">
                      {agent.enabledToolsCount}{" "}
                      {agent.enabledToolsCount === 1 ? "tool" : "tools"}
                    </td>
                    <td className="hidden px-3 py-2.5 text-right align-middle font-mono text-xs text-muted-foreground tabular-nums whitespace-nowrap lg:table-cell">
                      {formatRelativeOrShortDate(agent.updatedAt)}
                    </td>
                    <td className="px-3 py-2.5 text-right align-middle whitespace-nowrap">
                      <div className="inline-flex flex-wrap items-center justify-end gap-2">
                        <Link
                          href={`/studio/${agent.id}`}
                          className={buttonVariants({ variant: "outline", size: "sm" })}
                        >
                          <Pencil data-icon="inline-start" strokeWidth={1.5} aria-hidden="true" />
                          <span>Edit Agent</span>
                        </Link>
                        <Link
                          href={`/workspace/${agent.id}`}
                          className={buttonVariants({ variant: "default", size: "sm" })}
                        >
                          <Play data-icon="inline-start" strokeWidth={1.5} aria-hidden="true" />
                          <span>Open Workspace</span>
                        </Link>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </MotionStaggerGroup>
      ) : (
        <MotionStaggerGroup className="grid gap-3 md:grid-cols-2">
          {filtered.map((agent) => {
            const OutputIcon =
              agent.outputFormat === "spreadsheet" ? FileSpreadsheet : FileText;
            return (
              <div
                key={agent.id}
                data-animate-item
                className="flex flex-col justify-between gap-4 rounded-lg border border-border bg-card p-4"
              >
                <div className="flex flex-col gap-2">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <h2 className="text-[15px] font-semibold leading-[22px] text-foreground">
                      {agent.name}
                    </h2>
                    {agent.templateId ? (
                      <Badge variant="outline" className="font-mono text-xs">
                        {agent.templateId}
                      </Badge>
                    ) : null}
                  </div>
                  <p className="line-clamp-2 text-[13px] leading-[18px] text-muted-foreground">
                    {agent.description || "Custom agent definition."}
                  </p>
                  <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-muted-foreground">
                    <span className="inline-flex items-center gap-1.5 text-foreground">
                      <OutputIcon className="size-3.5 text-primary-text" aria-hidden="true" />
                      <span>{formatOutputFormatLabel(agent.outputFormat)}</span>
                    </span>
                    <span className="inline-flex items-center gap-1.5 tabular-nums">
                      <Wrench className="size-3.5" aria-hidden="true" />
                      <span>
                        {agent.enabledToolsCount}{" "}
                        {agent.enabledToolsCount === 1
                          ? "enabled tool"
                          : "enabled tools"}
                      </span>
                    </span>
                    <span className="font-mono tabular-nums">
                      v{agent.definitionVersion}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
                  <span className="font-mono tabular-nums">
                    Updated {formatRelativeOrShortDate(agent.updatedAt)}
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`/studio/${agent.id}`}
                      className={buttonVariants({ variant: "outline", size: "sm" })}
                    >
                      <Pencil data-icon="inline-start" strokeWidth={1.5} aria-hidden="true" />
                      <span>Edit Agent</span>
                    </Link>
                    <Link
                      href={`/workspace/${agent.id}`}
                      className={buttonVariants({ variant: "default", size: "sm" })}
                    >
                      <Play data-icon="inline-start" strokeWidth={1.5} aria-hidden="true" />
                      <span>Open Workspace</span>
                    </Link>
                  </div>
                </div>
              </div>
            );
          })}
        </MotionStaggerGroup>
      )}
    </div>
  );
}
