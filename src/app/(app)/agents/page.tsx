import { Suspense } from "react";
import Link from "next/link";
import { Plus, Workflow } from "lucide-react";
import AgentsLoading from "@/app/(app)/agents/loading";
import { AgentsDirectory } from "@/components/agents/agents-directory";
import { PageContainer } from "@/components/layout/page-container";
import { EmptyState, ErrorState } from "@/components/shared/empty-state";
import { PageHeading } from "@/components/shared/page-heading";
import { buttonVariants } from "@/components/ui/button";
import { loadCurrentDemoWorkspaceData } from "@/lib/dashboard/workspace-data";

async function AgentsContent() {
  const workspace = await loadCurrentDemoWorkspaceData({
    recentAgentLimit: 100,
    recentActivityLimit: 10,
  });

  return (
    <PageContainer>
      <PageHeading
        title="My Agents"
        description="Manage specialized AI agents saved in your current demo workspace, inspect tool bindings, and launch runs."
        actions={
          <>
            <Link
              href="/templates"
              className={buttonVariants({ variant: "outline", size: "default" })}
            >
              <span>Browse Templates</span>
            </Link>
            <Link
              href="/studio/new"
              className={buttonVariants({ variant: "default", size: "default" })}
            >
              <Plus data-icon="inline-start" strokeWidth={1.5} aria-hidden="true" />
              <span>Create Agent</span>
            </Link>
          </>
        }
      />

      {workspace.status === "error" && workspace.errorMessage ? (
        <ErrorState
          title="Unable to retrieve workspace agents"
          description={workspace.errorMessage}
        />
      ) : workspace.allAgents.length === 0 ? (
        <EmptyState
          icon={Workflow}
          title="No agents in your workspace yet."
          description="Create a custom AI agent in Agent Studio or start from the Scholarship Discovery template."
          actionLabel="Build Your First Agent"
          actionHref="/studio/new"
        />
      ) : (
        <AgentsDirectory agents={workspace.allAgents} />
      )}
    </PageContainer>
  );
}

export default function AgentsPage() {
  return (
    <Suspense fallback={<AgentsLoading />}>
      <AgentsContent />
    </Suspense>
  );
}
