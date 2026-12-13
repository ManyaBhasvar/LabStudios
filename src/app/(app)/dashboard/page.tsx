import { Suspense } from "react";
import Link from "next/link";
import { LayoutGrid, Plus } from "lucide-react";
import DashboardLoading from "@/app/(app)/dashboard/loading";
import { DashboardStatsStrip } from "@/components/dashboard/dashboard-stats";
import { FeaturedTemplate } from "@/components/dashboard/featured-template";
import { RecentActivity } from "@/components/dashboard/recent-activity";
import { RecentAgents } from "@/components/dashboard/recent-agents";
import { PageContainer } from "@/components/layout/page-container";
import { ErrorState } from "@/components/shared/empty-state";
import { MotionStaggerGroup } from "@/components/shared/motion-scope";
import { PageHeading } from "@/components/shared/page-heading";
import { buttonVariants } from "@/components/ui/button";
import { loadCurrentDemoWorkspaceData } from "@/lib/dashboard/workspace-data";
import { SCHOLARSHIP_DISCOVERY_TEMPLATE } from "@/templates/scholarship-discovery/template";

async function DashboardContent() {
  const workspace = await loadCurrentDemoWorkspaceData({
    recentAgentLimit: 5,
    recentActivityLimit: 6,
  });

  return (
    <PageContainer>
      <PageHeading
        title="Your AI agent workspace"
        description="Create specialized agents, execute real tasks, and deliver reliable results through an adaptive AI harness."
        actions={
          <>
            <Link
              href="/templates"
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              <LayoutGrid data-icon="inline-start" aria-hidden="true" />
              <span>Browse templates</span>
            </Link>
            <Link
              href="/studio/new"
              className={buttonVariants({ variant: "default", size: "sm" })}
            >
              <Plus data-icon="inline-start" aria-hidden="true" />
              <span>Create Agent</span>
            </Link>
          </>
        }
      />

      {workspace.status === "error" && workspace.errorMessage ? (
        <ErrorState
          title="Unable to load workspace statistics"
          description={workspace.errorMessage}
        />
      ) : null}

      <MotionStaggerGroup className="flex flex-col gap-8">
        <DashboardStatsStrip stats={workspace.stats} />

        <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
          <div className="flex min-w-0 flex-col gap-6">
            <RecentActivity activity={workspace.recentActivity} />
            <RecentAgents agents={workspace.recentAgents} />
          </div>
          <div className="min-w-0">
            <FeaturedTemplate template={SCHOLARSHIP_DISCOVERY_TEMPLATE} />
          </div>
        </div>
      </MotionStaggerGroup>
    </PageContainer>
  );
}

export default function DashboardPage() {
  return (
    <Suspense fallback={<DashboardLoading />}>
      <DashboardContent />
    </Suspense>
  );
}
