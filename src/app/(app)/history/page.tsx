import { Suspense } from "react";
import Link from "next/link";
import { History } from "lucide-react";
import HistoryLoading from "@/app/(app)/history/loading";
import { RunHistoryClient } from "@/components/history/run-history";
import { PageContainer } from "@/components/layout/page-container";
import { EmptyState, ErrorState } from "@/components/shared/empty-state";
import { PageHeading } from "@/components/shared/page-heading";
import { buttonVariants } from "@/components/ui/button";
import { loadRunHistoryForSession } from "@/lib/runs/history-read-model";

async function HistoryContent() {
  const history = await loadRunHistoryForSession({ limit: 20, offset: 0 });

  return (
    <PageContainer>
      <PageHeading
        title="Run History"
        description="Inspect persisted executions scoped to your workspace, reopen historical timelines with immutable snapshots, and download available deliverables."
        actions={
          <Link
            href="/agents"
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            <span>Open My Agents</span>
          </Link>
        }
      />

      {history.status === "uninitialized" ? (
        <EmptyState
          icon={History}
          title="Demo workspace session initializing"
          description="Your isolated demo workspace session is preparing. Reload once ready to browse runs recorded in this browser workspace."
          actionLabel="Go to Dashboard"
          actionHref="/dashboard"
        />
      ) : history.status === "error" && history.errorMessage ? (
        <ErrorState
          title="Unable to retrieve run history"
          description={history.errorMessage}
        />
      ) : (
        <RunHistoryClient initialData={history} />
      )}
    </PageContainer>
  );
}

export default function HistoryPage() {
  return (
    <Suspense fallback={<HistoryLoading />}>
      <HistoryContent />
    </Suspense>
  );
}
