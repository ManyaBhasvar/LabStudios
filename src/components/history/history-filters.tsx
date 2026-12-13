"use client";

import { RotateCcw, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { RunHistoryAgentOption } from "@/lib/runs/history-read-model";
import { RUN_STATUSES, type RunStatus } from "@/types/run";

const STATUS_LABELS: Record<RunStatus | "all", string> = {
  all: "All statuses",
  pending: "Pending",
  running: "Running",
  paused: "Paused",
  awaiting_input: "Awaiting Input",
  awaiting_approval: "Awaiting Approval",
  completed: "Completed",
  partially_completed: "Partially Completed",
  stopped: "Stopped",
  failed: "Failed",
};

export function HistoryFilters({
  agents,
  selectedAgentId,
  selectedStatus,
  searchDraft,
  isLoading,
  hasActiveFilters,
  onAgentChange,
  onStatusChange,
  onSearchDraftChange,
  onSubmitSearch,
  onResetFilters,
}: {
  agents: readonly RunHistoryAgentOption[];
  selectedAgentId: string | "all";
  selectedStatus: RunStatus | "all";
  searchDraft: string;
  isLoading: boolean;
  hasActiveFilters: boolean;
  onAgentChange: (agentId: string | "all") => void;
  onStatusChange: (status: RunStatus | "all") => void;
  onSearchDraftChange: (value: string) => void;
  onSubmitSearch: () => void;
  onResetFilters: () => void;
}) {
  const selectedAgentLabel =
    selectedAgentId === "all"
      ? "All agents"
      : agents.find((a) => a.id === selectedAgentId)?.name ?? "Selected agent";

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmitSearch();
      }}
      aria-label="Filter run history"
      className="flex flex-wrap items-end justify-between gap-3 rounded-lg border border-border bg-card p-3"
    >
      <div className="flex min-w-0 flex-1 flex-wrap items-end gap-2.5">
        <div className="flex min-w-[220px] flex-1 flex-col gap-1 sm:max-w-xs">
          <Label htmlFor="history-search" className="text-xs text-muted-foreground">
            Search Agent or Objective
          </Label>
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              id="history-search"
              type="search"
              value={searchDraft}
              onChange={(e) => onSearchDraftChange(e.target.value)}
              placeholder="Search runs..."
              className="h-8 bg-background pl-8 text-xs"
            />
          </div>
        </div>

        <div className="flex min-w-[160px] flex-col gap-1">
          <Label htmlFor="history-agent-filter" className="text-xs text-muted-foreground">
            Agent
          </Label>
          <Select
            value={selectedAgentId}
            onValueChange={(value) => {
              if (value) onAgentChange(value);
            }}
          >
            <SelectTrigger id="history-agent-filter" className="h-8 w-full bg-background text-xs">
              <SelectValue>{selectedAgentLabel}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="all">All agents</SelectItem>
                {agents.map((agent) => (
                  <SelectItem key={agent.id} value={agent.id}>
                    {agent.name}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>

        <div className="flex min-w-[155px] flex-col gap-1">
          <Label htmlFor="history-status-filter" className="text-xs text-muted-foreground">
            Status
          </Label>
          <Select
            value={selectedStatus}
            onValueChange={(value) => {
              if (value) onStatusChange(value as RunStatus | "all");
            }}
          >
            <SelectTrigger id="history-status-filter" className="h-8 w-full bg-background text-xs">
              <SelectValue>{STATUS_LABELS[selectedStatus]}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="all">All statuses</SelectItem>
                {RUN_STATUSES.map((status) => (
                  <SelectItem key={status} value={status}>
                    {STATUS_LABELS[status]}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="flex items-center gap-2">
        <Button
          type="submit"
          variant="default"
          size="default"
          disabled={isLoading}
        >
          Apply
        </Button>
        {hasActiveFilters ? (
          <Button
            type="button"
            variant="ghost"
            size="default"
            disabled={isLoading}
            onClick={onResetFilters}
          >
            <RotateCcw data-icon="inline-start" aria-hidden="true" />
            <span>Reset</span>
          </Button>
        ) : null}
      </div>
    </form>
  );
}
