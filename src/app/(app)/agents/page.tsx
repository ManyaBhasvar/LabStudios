import { Suspense } from "react";
import Link from "next/link";
import { Bot, FileSpreadsheet, FileText, Pencil, Play, Plus, Wrench } from "lucide-react";
import AgentsLoading from "@/app/(app)/agents/loading";
import { PageContainer } from "@/components/layout/page-container";
import { EmptyState, ErrorState } from "@/components/shared/empty-state";
import { MotionStaggerGroup } from "@/components/shared/motion-scope";
import { PageHeading } from "@/components/shared/page-heading";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  formatOutputFormatLabel,
  formatRelativeOrShortDate,
} from "@/lib/dashboard/formatters";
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
        description="Manage specialized AI agents saved in your current demo workspace, edit existing configurations, or build a new custom agent in Agent Studio."
        actions={
          <>
            <Link
              href="/templates"
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              <span>Browse Templates</span>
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
          title="Unable to retrieve workspace agents"
          description={workspace.errorMessage}
        />
      ) : workspace.allAgents.length === 0 ? (
        <EmptyState
          icon={Bot}
          title="No agents in your workspace yet."
          description="Create a custom AI agent in Agent Studio or start from the Scholarship Discovery template."
          actionLabel="Build Your First Agent"
          actionHref="/studio/new"
        />
      ) : (
        <MotionStaggerGroup className="grid gap-4 md:grid-cols-2">
          {workspace.allAgents.map((agent) => {
            const OutputIcon =
              agent.outputFormat === "spreadsheet" ? FileSpreadsheet : FileText;
            return (
              <Card
                key={agent.id}
                data-animate-item
                className="border border-border bg-card ring-0"
              >
                <CardHeader className="gap-2 border-b border-border pb-3.5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <CardTitle className="text-base font-semibold text-foreground">
                      {agent.name}
                    </CardTitle>
                    {agent.templateId ? (
                      <Badge variant="outline" className="font-mono text-xs">
                        {agent.templateId}
                      </Badge>
                    ) : null}
                  </div>
                  <CardDescription className="line-clamp-2 leading-relaxed">
                    {agent.description || "Custom agent definition."}
                  </CardDescription>
                </CardHeader>

                <CardContent className="flex flex-wrap items-center gap-4 pt-3.5 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5 text-foreground">
                    <OutputIcon
                      className="size-3.5 text-primary-text"
                      aria-hidden="true"
                    />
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
                </CardContent>

                <CardFooter className="flex-wrap items-center justify-between gap-2 border-t border-border bg-muted/30 text-xs text-muted-foreground">
                  <div className="flex items-center gap-3">
                    <span className="font-mono tabular-nums">
                      v{agent.definitionVersion}
                    </span>
                    <span className="tabular-nums">
                      Updated {formatRelativeOrShortDate(agent.updatedAt)}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`/studio/${agent.id}`}
                      className={buttonVariants({ variant: "outline", size: "sm" })}
                    >
                      <Pencil data-icon="inline-start" aria-hidden="true" />
                      <span>Edit Agent</span>
                    </Link>
                    <Link
                      href={`/workspace/${agent.id}`}
                      className={buttonVariants({ variant: "default", size: "sm" })}
                    >
                      <Play data-icon="inline-start" aria-hidden="true" />
                      <span>Open Workspace</span>
                    </Link>
                  </div>
                </CardFooter>
              </Card>
            );
          })}
        </MotionStaggerGroup>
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
