"use client";

import { useState } from "react";
import { AlertCircle } from "lucide-react";
import { HistoryFilters } from "@/components/history/history-filters";
import { HistoryList } from "@/components/history/history-list";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { fetchRunHistoryPageRequest } from "@/lib/runs/client";
import type { RunHistoryPageData } from "@/lib/runs/history-read-model";
import type { RunStatus } from "@/types/run";

export function RunHistoryClient({
  initialData,
}: {
  initialData: RunHistoryPageData;
}) {
  const [data, setData] = useState<RunHistoryPageData>(initialData);
  const [selectedAgentId, setSelectedAgentId] = useState<string | "all">(
    initialData.appliedFilters.agentId
  );
  const [selectedStatus, setSelectedStatus] = useState<RunStatus | "all">(
    initialData.appliedFilters.status
  );
  const [searchDraft, setSearchDraft] = useState(
    initialData.appliedFilters.search
  );
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(
    initialData.errorMessage
  );

  const hasActiveFilters =
    selectedAgentId !== "all" ||
    selectedStatus !== "all" ||
    searchDraft.trim().length > 0 ||
    data.appliedFilters.search.length > 0;

  async function applyQuery(params: {
    agentId: string | "all";
    status: RunStatus | "all";
    search: string;
    offset: number;
    append?: boolean;
  }) {
    if (isLoading) return;
    setIsLoading(true);
    setErrorMessage(null);

    try {
      const next = await fetchRunHistoryPageRequest({
        agentId: params.agentId,
        status: params.status,
        search: params.search,
        limit: 20,
        offset: params.offset,
      });
      if (next.status === "error") {
        setErrorMessage(
          next.errorMessage ?? "Unable to load run history right now."
        );
        return;
      }

      setData((prev) => ({
        ...next,
        items: params.append ? [...prev.items, ...next.items] : next.items,
      }));
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Unable to query historical runs right now."
      );
    } finally {
      setIsLoading(false);
    }
  }

  function handleResetFilters() {
    setSelectedAgentId("all");
    setSelectedStatus("all");
    setSearchDraft("");
    void applyQuery({
      agentId: "all",
      status: "all",
      search: "",
      offset: 0,
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <HistoryFilters
        agents={data.agents}
        selectedAgentId={selectedAgentId}
        selectedStatus={selectedStatus}
        searchDraft={searchDraft}
        isLoading={isLoading}
        hasActiveFilters={hasActiveFilters}
        onAgentChange={(agentId) => {
          setSelectedAgentId(agentId);
          void applyQuery({
            agentId,
            status: selectedStatus,
            search: searchDraft,
            offset: 0,
          });
        }}
        onStatusChange={(status) => {
          setSelectedStatus(status);
          void applyQuery({
            agentId: selectedAgentId,
            status,
            search: searchDraft,
            offset: 0,
          });
        }}
        onSearchDraftChange={setSearchDraft}
        onSubmitSearch={() =>
          void applyQuery({
            agentId: selectedAgentId,
            status: selectedStatus,
            search: searchDraft,
            offset: 0,
          })
        }
        onResetFilters={handleResetFilters}
      />

      {errorMessage ? (
        <Alert variant="destructive">
          <AlertCircle className="size-4" aria-hidden="true" />
          <AlertTitle>Unable to retrieve run history</AlertTitle>
          <AlertDescription>{errorMessage}</AlertDescription>
        </Alert>
      ) : null}

      <HistoryList
        items={data.items}
        totalMatchingRuns={data.totalMatchingRuns}
        totalOwnerRuns={data.totalOwnerRuns}
        hasMore={data.hasMore}
        isLoading={isLoading}
        hasActiveFilters={hasActiveFilters}
        onLoadMore={() =>
          void applyQuery({
            agentId: selectedAgentId,
            status: selectedStatus,
            search: data.appliedFilters.search,
            offset: data.items.length,
            append: true,
          })
        }
        onResetFilters={handleResetFilters}
      />
    </div>
  );
}
