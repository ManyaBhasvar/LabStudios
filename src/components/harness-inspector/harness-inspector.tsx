"use client";

import { ShieldCheck } from "lucide-react";
import { AdaptationHistoryPanel } from "@/components/harness-inspector/adaptation-history";
import { CapabilitiesPanel } from "@/components/harness-inspector/capabilities-panel";
import { ConfigurationPanel } from "@/components/harness-inspector/configuration-panel";
import { ContextHealthPanel } from "@/components/harness-inspector/context-health-panel";
import { EvidencePanel } from "@/components/harness-inspector/evidence-panel";
import { ExecutionIntelligencePanel } from "@/components/harness-inspector/execution-intelligence-panel";
import { RecoveryPanel } from "@/components/harness-inspector/recovery-panel";
import { ResourcesPanel } from "@/components/harness-inspector/resources-panel";
import { SafetyPanel } from "@/components/harness-inspector/safety-panel";
import { SkillsPanel } from "@/components/harness-inspector/skills-panel";
import { VerificationPanel } from "@/components/harness-inspector/verification-panel";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type {
  WorkspaceAgentContext,
  WorkspaceRunDetail,
} from "@/lib/runs/schemas";

export function HarnessInspector({
  agent,
  run,
}: {
  agent: WorkspaceAgentContext;
  run: WorkspaceRunDetail | null;
}) {
  if (!run) {
    return (
      <Card className="border border-border bg-card ring-0">
        <CardHeader className="border-b border-border pb-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck
                className="size-4 text-primary-text"
                aria-hidden="true"
              />
              <CardTitle>
                <h2 className="text-base font-semibold text-foreground">
                  Harness Inspector
                </h2>
              </CardTitle>
            </div>
            <Badge variant="outline">Standby</Badge>
          </div>
          <CardDescription className="text-xs text-muted-foreground">
            Read-only telemetry compiled strictly from persisted Dynamic Harness state.
          </CardDescription>
        </CardHeader>

        <CardContent className="flex flex-col gap-4 pt-5 text-xs">
          <p className="leading-relaxed text-muted-foreground">
            Start a run or select an existing run from the left panel to inspect compiled runtime configurations, adaptive context health, capability transitions, loop detections, checkpoint recovery, evidence provenance, and Resource Governor usage.
          </p>

          <CapabilitiesPanel enabledTools={agent.enabledTools} activeTools={null} />
          <SkillsPanel enabledSkills={agent.enabledSkills} activeSkills={null} />
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="border border-border bg-card ring-0">
      <CardHeader className="border-b border-border pb-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck
              className="size-4 text-primary-text"
              aria-hidden="true"
            />
            <CardTitle>
              <h2 className="text-base font-semibold text-foreground">
                Harness Inspector
              </h2>
            </CardTitle>
          </div>
          {run.runtimeHarnessConfig ? (
            <Badge
              variant="outline"
              className="border-primary/45 bg-primary/15 font-mono text-primary-text"
            >
              v{run.runtimeHarnessConfig.version} •{" "}
              {run.runtimeHarnessConfig.executionStage}
            </Badge>
          ) : (
            <Badge variant="outline" className="font-mono">
              Pending
            </Badge>
          )}
        </div>
        <CardDescription className="text-xs text-muted-foreground">
          Read-only persisted harness runtime telemetry. No metrics are simulated or client-editable.
        </CardDescription>
      </CardHeader>

      <CardContent className="p-0">
        <Tabs defaultValue="config" className="gap-0">
          <div className="border-b border-border px-4 py-2">
            <TabsList className="grid w-full grid-cols-4">
              <TabsTrigger value="config" className="text-xs">
                Config
              </TabsTrigger>
              <TabsTrigger value="intel" className="text-xs">
                Intel
              </TabsTrigger>
              <TabsTrigger value="resources" className="text-xs">
                Usage
              </TabsTrigger>
              <TabsTrigger value="verify" className="text-xs">
                Verify
              </TabsTrigger>
            </TabsList>
          </div>

          <ScrollArea className="max-h-[600px] px-4">
            <TabsContent value="config">
              <ConfigurationPanel config={run.runtimeHarnessConfig} />
              <ContextHealthPanel metrics={run.contextHealth} />
              <CapabilitiesPanel
                enabledTools={run.enabledTools}
                activeTools={run.runtimeHarnessConfig?.activeTools ?? null}
              />
              <SkillsPanel
                enabledSkills={run.enabledSkills}
                activeSkills={run.runtimeHarnessConfig?.activeSkills ?? null}
              />
              <AdaptationHistoryPanel history={run.adaptationHistory} />
            </TabsContent>

            <TabsContent value="intel">
              <ExecutionIntelligencePanel intelligence={run.intelligence} />
              <RecoveryPanel recovery={run.recovery} />
            </TabsContent>

            <TabsContent value="resources">
              <ResourcesPanel resources={run.resources} />
            </TabsContent>

            <TabsContent value="verify">
              <EvidencePanel evidence={run.evidence} />
              <VerificationPanel verification={run.verification} />
              <SafetyPanel
                safety={run.safety}
                pendingApproval={run.pendingApproval}
                approvals={run.approvals}
              />
            </TabsContent>
          </ScrollArea>
        </Tabs>
      </CardContent>
    </Card>
  );
}
