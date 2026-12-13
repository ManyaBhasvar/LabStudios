import { Suspense } from "react";
import Link from "next/link";
import { Workflow } from "lucide-react";
import WorkspaceLoading from "@/app/(app)/workspace/[id]/loading";
import { PageContainer } from "@/components/layout/page-container";
import { EmptyState, ErrorState } from "@/components/shared/empty-state";
import { buttonVariants } from "@/components/ui/button";
import { AgentWorkspace } from "@/components/workspace/agent-workspace";
import { loadWorkspacePageForSession } from "@/lib/runs/run-read-model";

async function WorkspaceContent({
  agentId,
  selectedRunId,
}: {
  agentId: string;
  selectedRunId?: string;
}) {
  const result = await loadWorkspacePageForSession(agentId, selectedRunId);

  if (result.status === "ready") {
    const workspaceKey = `${agentId}:${selectedRunId ?? "new"}:${result.data.selectedRun?.updatedAt ?? "none"}`;
    return (
      <PageContainer fullWidth>
        <AgentWorkspace key={workspaceKey} initialData={result.data} />
      </PageContainer>
    );
  }

  if (result.status === "uninitialized") {
    return (
      <PageContainer>
        <EmptyState
          icon={Workflow}
          title="Demo workspace session not ready"
          description="Your workspace session cookie is still initializing or expired. Return to My Agents or reload to initialize an isolated session."
          actionLabel="Go to My Agents"
          actionHref="/agents"
        />
      </PageContainer>
    );
  }

  if (result.status === "error") {
    return (
      <PageContainer>
        <ErrorState
          title="Unable to open Agent Workspace"
          description={result.message}
        />
      </PageContainer>
    );
  }

  return (
    <PageContainer>
      <div className="flex flex-col gap-4 rounded-lg border border-border bg-card p-6">
        <div className="flex items-center gap-2.5 text-foreground">
          <Workflow className="size-4 text-muted-foreground" aria-hidden="true" />
          <h1 className="text-lg font-semibold">Workspace not found</h1>
        </div>
        <p className="max-w-lg text-sm leading-relaxed text-muted-foreground">
          This agent does not exist or belongs to a different demo workspace session.
        </p>
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Link
            href="/agents"
            className={buttonVariants({ variant: "default", size: "sm" })}
          >
            Back to My Agents
          </Link>
          <Link
            href="/studio/new"
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            Create New Agent
          </Link>
        </div>
      </div>
    </PageContainer>
  );
}

export default async function AgentWorkspacePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ runId?: string }>;
}) {
  const { id } = await params;
  const resolvedSearch = await searchParams;
  const selectedRunId =
    typeof resolvedSearch?.runId === "string"
      ? resolvedSearch.runId
      : undefined;

  return (
    <Suspense fallback={<WorkspaceLoading />}>
      <WorkspaceContent agentId={id} selectedRunId={selectedRunId} />
    </Suspense>
  );
}
