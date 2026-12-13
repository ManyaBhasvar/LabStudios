import { Suspense } from "react";
import Link from "next/link";
import { Workflow } from "lucide-react";
import StudioLoading from "@/app/(app)/studio/[id]/loading";
import { PageContainer } from "@/components/layout/page-container";
import { EmptyState, ErrorState } from "@/components/shared/empty-state";
import { AgentStudio } from "@/components/studio/agent-studio";
import { buttonVariants } from "@/components/ui/button";
import {
  loadEditableAgentForSession,
  loadStudioCatalog,
} from "@/lib/agents/studio-data";

async function EditAgentContent({ id }: { id: string }) {
  const catalog = loadStudioCatalog();
  const result = await loadEditableAgentForSession(id);

  if (result.status === "ready") {
    return (
      <PageContainer fullWidth>
        <AgentStudio mode="edit" catalog={catalog} initialAgent={result.agent} />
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
          title="Unable to load agent"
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
          <h1 className="text-lg font-semibold">Agent not found</h1>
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

export default async function EditAgentStudioPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  return (
    <Suspense fallback={<StudioLoading />}>
      <EditAgentContent id={id} />
    </Suspense>
  );
}
