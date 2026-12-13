"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { animate, createScope } from "animejs";
import { AlertCircle, CheckCircle2, Layers } from "lucide-react";
import {
  GuardedLink,
  useUnsavedNavigationGuard,
} from "@/components/layout/unsaved-navigation-context";
import { AgentIdentity } from "@/components/studio/agent-identity";
import { AgentSummary } from "@/components/studio/agent-summary";
import { InstructionsEditor } from "@/components/studio/instructions-editor";
import { KnowledgeEditor } from "@/components/studio/knowledge-editor";
import { ModelConfiguration } from "@/components/studio/model-configuration";
import { OutputConfiguration } from "@/components/studio/output-configuration";
import { PermissionsSummary } from "@/components/studio/permissions-summary";
import { ResourceLimits } from "@/components/studio/resource-limits";
import { SkillSelector } from "@/components/studio/skill-selector";
import {
  STUDIO_SECTIONS,
  StudioNavigation,
} from "@/components/studio/studio-navigation";
import { SuccessCriteriaEditor } from "@/components/studio/success-criteria-editor";
import { ToolSelector } from "@/components/studio/tool-selector";
import { UnsavedChangesDialog } from "@/components/studio/unsaved-changes-dialog";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { MotionStaggerGroup } from "@/components/shared/motion-scope";
import { PageHeading } from "@/components/shared/page-heading";
import {
  agentStudioSubmissionSchema,
  buildDefaultNewAgentState,
  validateTemplateEditCompatibility,
  type StudioAgentInitialState,
  type StudioCatalog,
  type StudioOutputFormat,
  type StudioSkillId,
  type StudioToolId,
} from "@/lib/agents/configuration-schema";
import { SCHOLARSHIP_DISCOVERY_TEMPLATE_ID } from "@/templates/scholarship-discovery/template";

interface FormDraftState {
  name: string;
  description: string;
  instructions: string;
  knowledgeNotes: string;
  modelId: string;
  enabledTools: StudioToolId[];
  enabledSkills: StudioSkillId[];
  outputFormat: StudioOutputFormat;
  successCriteria: string[];
}

function toDraftState(agent: StudioAgentInitialState): FormDraftState {
  return {
    name: agent.name,
    description: agent.description,
    instructions: agent.instructions,
    knowledgeNotes: agent.knowledgeNotes,
    modelId: agent.modelId,
    enabledTools: [...agent.enabledTools],
    enabledSkills: [...agent.enabledSkills],
    outputFormat: agent.outputFormat,
    successCriteria: [...agent.successCriteria],
  };
}

function serializeDraft(draft: FormDraftState): string {
  return JSON.stringify({
    ...draft,
    enabledTools: [...draft.enabledTools].sort(),
    enabledSkills: [...draft.enabledSkills].sort(),
  });
}

const FIELD_TO_SECTION: Record<string, string> = {
  name: "identity",
  description: "identity",
  instructions: "instructions",
  knowledgeNotes: "knowledge",
  modelId: "model",
  enabledTools: "tools",
  enabledSkills: "skills",
  outputFormat: "output",
  successCriteria: "criteria",
};

const FIELD_TO_INPUT_ID: Record<string, string> = {
  name: "agent-name",
  description: "agent-description",
  instructions: "agent-instructions",
  knowledgeNotes: "agent-knowledge",
};

export function AgentStudio({
  mode,
  catalog,
  initialAgent,
}: {
  mode: "create" | "edit";
  catalog: StudioCatalog;
  initialAgent?: StudioAgentInitialState;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();

  const initialDraft = useMemo(() => {
    if (initialAgent) {
      return toDraftState(initialAgent);
    }
    const defaults = buildDefaultNewAgentState(catalog);
    return {
      name: defaults.name,
      description: defaults.description,
      instructions: defaults.instructions,
      knowledgeNotes: defaults.knowledgeNotes,
      modelId: defaults.modelId,
      enabledTools: [...defaults.enabledTools],
      enabledSkills: [...defaults.enabledSkills],
      outputFormat: defaults.outputFormat,
      successCriteria: [...defaults.successCriteria],
    };
  }, [catalog, initialAgent]);

  const [savedBaseline, setSavedBaseline] = useState<FormDraftState>(initialDraft);
  const [draft, setDraft] = useState<FormDraftState>(initialDraft);
  const [updatedAt, setUpdatedAt] = useState<string | null>(
    initialAgent?.updatedAt ?? null
  );
  const [definitionVersion, setDefinitionVersion] = useState<number | null>(
    initialAgent?.definitionVersion ?? null
  );
  const [activeSection, setActiveSection] = useState<string>(
    STUDIO_SECTIONS[0].id
  );
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [saveNotice, setSaveNotice] = useState<string | null>(() => {
    const savedParam = searchParams.get("saved");
    if (savedParam === "created") {
      return "Agent created and saved to your workspace.";
    }
    if (savedParam === "template") {
      return "Scholarship Discovery Agent instantiated with your student profile.";
    }
    return null;
  });
  const [isSaving, setIsSaving] = useState(false);
  const [discardDialogOpen, setDiscardDialogOpen] = useState(false);
  const [pendingLeaveTarget, setPendingLeaveTarget] = useState<string>("/agents");
  const [clientSubmissionId] = useState(() =>
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : undefined
  );

  const feedbackRef = useRef<HTMLDivElement | null>(null);
  const templateId = initialAgent?.templateId ?? null;
  const isScholarshipTemplate =
    templateId === SCHOLARSHIP_DISCOVERY_TEMPLATE_ID;
  const isDirty = serializeDraft(draft) !== serializeDraft(savedBaseline);

  useUnsavedNavigationGuard({
    isDirty,
    onRequestLeave: (targetHref) => {
      setPendingLeaveTarget(targetHref);
      setDiscardDialogOpen(true);
    },
  });

  useEffect(() => {
    if (!isDirty) return;
    function handleBeforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [isDirty]);

  useEffect(() => {
    const node = feedbackRef.current;
    if (!node || (!saveNotice && !submitError)) return;

    const scope = createScope({
      root: node,
      mediaQueries: {
        reducedMotion: "(prefers-reduced-motion: reduce)",
      },
    }).add((self) => {
      if (self?.matches.reducedMotion) return;
      animate(node, {
        opacity: [0.6, 1],
        y: [-4, 0],
        duration: 200,
        ease: "out(2)",
      });
    });

    return () => scope.revert();
  }, [saveNotice, submitError]);

  const sectionErrors = useMemo(() => {
    const map: Record<string, boolean> = {};
    for (const [key, errs] of Object.entries(fieldErrors)) {
      if (errs && errs.length > 0 && FIELD_TO_SECTION[key]) {
        map[FIELD_TO_SECTION[key]] = true;
      }
    }
    return map;
  }, [fieldErrors]);

  function clearFieldError(field: string) {
    if (!fieldErrors[field]) return;
    setFieldErrors((prev) => {
      const next = { ...prev };
      delete next[field];
      return next;
    });
  }

  function handleSelectSection(sectionId: string) {
    setActiveSection(sectionId);
    const target = document.getElementById(`section-${sectionId}`);
    if (!target) return;
    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    target.scrollIntoView({
      behavior: prefersReduced ? "auto" : "smooth",
      block: "start",
    });
  }

  function focusFirstInvalid(errors: Record<string, string[]>) {
    for (const key of Object.keys(errors)) {
      const inputId = FIELD_TO_INPUT_ID[key];
      if (inputId) {
        const el = document.getElementById(inputId);
        if (el instanceof HTMLElement) {
          el.focus();
          return;
        }
      }
      const section = FIELD_TO_SECTION[key];
      if (section) {
        handleSelectSection(section);
        return;
      }
    }
  }

  function toggleTool(toolId: StudioToolId, enabled: boolean) {
    clearFieldError("enabledTools");
    clearFieldError("outputFormat");
    setSaveNotice(null);
    setDraft((prev) => ({
      ...prev,
      enabledTools: enabled
        ? prev.enabledTools.includes(toolId)
          ? prev.enabledTools
          : [...prev.enabledTools, toolId]
        : prev.enabledTools.filter((t) => t !== toolId),
    }));
  }

  function toggleSkill(skillId: StudioSkillId, enabled: boolean) {
    clearFieldError("enabledSkills");
    setSaveNotice(null);
    setDraft((prev) => ({
      ...prev,
      enabledSkills: enabled
        ? prev.enabledSkills.includes(skillId)
          ? prev.enabledSkills
          : [...prev.enabledSkills, skillId]
        : prev.enabledSkills.filter((s) => s !== skillId),
    }));
  }

  function handleReset() {
    setDraft(savedBaseline);
    setFieldErrors({});
    setSubmitError(null);
  }

  function handleCancel() {
    if (isDirty) {
      setPendingLeaveTarget("/agents");
      setDiscardDialogOpen(true);
      return;
    }
    router.push("/agents");
  }

  function handleOpenWorkspace() {
    if (!initialAgent?.id) return;
    const target = `/workspace/${initialAgent.id}`;
    if (isDirty) {
      setPendingLeaveTarget(target);
      setDiscardDialogOpen(true);
      return;
    }
    router.push(target);
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSaving) return;

    setSaveNotice(null);
    setSubmitError(null);

    const payload = {
      name: draft.name,
      description: draft.description,
      instructions: draft.instructions,
      knowledgeNotes: draft.knowledgeNotes,
      modelProvider: "gemini" as const,
      modelId: draft.modelId,
      enabledTools: draft.enabledTools,
      enabledSkills: draft.enabledSkills,
      outputFormat: draft.outputFormat,
      successCriteria: draft.successCriteria,
      ...(mode === "edit" && updatedAt ? { expectedUpdatedAt: updatedAt } : {}),
      ...(mode === "create" && clientSubmissionId
        ? { clientSubmissionId }
        : {}),
    };

    const parsed = agentStudioSubmissionSchema.safeParse(payload);
    if (!parsed.success) {
      const nextErrors: Record<string, string[]> = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path.length > 0 ? String(issue.path[0]) : "_form";
        nextErrors[key] = [...(nextErrors[key] ?? []), issue.message];
      }
      setFieldErrors(nextErrors);
      setSubmitError(
        "Resolve the configuration issue(s) highlighted below:"
      );
      focusFirstInvalid(nextErrors);
      return;
    }

    const templateIssues = validateTemplateEditCompatibility({
      templateId,
      submission: parsed.data,
    });
    if (templateIssues.length > 0) {
      const nextErrors = { enabledTools: templateIssues };
      setFieldErrors(nextErrors);
      setSubmitError(templateIssues[0]);
      focusFirstInvalid(nextErrors);
      return;
    }

    setFieldErrors({});
    setIsSaving(true);

    try {
      const endpoint =
        mode === "create"
          ? "/api/agents"
          : `/api/agents/${encodeURIComponent(initialAgent!.id)}`;
      const method = mode === "create" ? "POST" : "PATCH";

      const response = await fetch(endpoint, {
        method,
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      });

      const body = (await response.json().catch(() => null)) as {
        error?: string;
        fieldErrors?: Record<string, string[]>;
        agent?: StudioAgentInitialState;
      } | null;

      if (!response.ok || !body?.agent) {
        if (body?.fieldErrors) {
          setFieldErrors(body.fieldErrors);
          focusFirstInvalid(body.fieldErrors);
        }
        setSubmitError(
          body?.error ??
            `Unable to ${mode === "create" ? "create" : "save"} agent (status ${response.status}).`
        );
        return;
      }

      if (mode === "create") {
        setSavedBaseline(draft);
        router.push(`/studio/${body.agent.id}?saved=created`);
        router.refresh();
        return;
      }

      const persistedDraft = toDraftState(body.agent);
      setSavedBaseline(persistedDraft);
      setDraft(persistedDraft);
      setUpdatedAt(body.agent.updatedAt);
      setDefinitionVersion(body.agent.definitionVersion);
      setSaveNotice(
        `Saved "${body.agent.name}" (definition v${body.agent.definitionVersion}).`
      );
      router.refresh();
    } catch {
      setSubmitError(
        "Network error while contacting the workspace API. Your unsaved edits remain intact."
      );
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <MotionStaggerGroup className="flex flex-col gap-6">
      <PageHeading
        title={
          mode === "create"
            ? "New Custom Agent"
            : savedBaseline.name || "Edit Agent"
        }
        description={
          mode === "create"
            ? "Define instructions, authorized tools, trusted skills, and deliverable format using the shared Dynamic Harness contract."
            : "Update agent configuration safely. Existing runs keep their immutable snapshot."
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {templateId ? (
              <Badge
                variant="outline"
                className="h-6 gap-1.5 rounded-full border-border bg-secondary px-2.5 text-xs font-medium text-foreground"
              >
                <Layers className="size-3 text-primary-text" aria-hidden="true" />
                <span>{templateId}</span>
              </Badge>
            ) : null}
            <GuardedLink
              href="/templates/scholarship-discovery"
              className={buttonVariants({ variant: "outline", size: "default" })}
            >
              Scholarship Template
            </GuardedLink>
            {mode === "edit" && initialAgent?.id ? (
              <button
                type="button"
                onClick={handleOpenWorkspace}
                className={buttonVariants({ variant: "default", size: "default" })}
              >
                <span>Open Workspace</span>
              </button>
            ) : null}
          </div>
        }
      />

      {(saveNotice || submitError) && (
        <div ref={feedbackRef}>
          {saveNotice ? (
            <Alert className="border-success/40 bg-success/10 text-foreground">
              <CheckCircle2 className="size-4 text-success" aria-hidden="true" />
              <AlertTitle>Configuration saved</AlertTitle>
              <AlertDescription>{saveNotice}</AlertDescription>
            </Alert>
          ) : null}
          {submitError ? (
            <Alert id="studio-error-summary" variant="destructive">
              <AlertCircle className="size-4" aria-hidden="true" />
              <AlertTitle>Unable to save agent configuration</AlertTitle>
              <AlertDescription className="flex flex-col gap-1">
                <span>{submitError}</span>
                {Object.entries(fieldErrors)
                  .filter(([, errs]) => errs && errs.length > 0)
                  .map(([key, errs]) => (
                    <span key={key} className="text-xs">
                      • {errs[0]}
                    </span>
                  ))}
              </AlertDescription>
            </Alert>
          ) : null}
        </div>
      )}

      <form
        noValidate
        onSubmit={handleSubmit}
        className="grid gap-6 lg:grid-cols-[180px_minmax(0,1fr)] xl:grid-cols-[180px_minmax(0,1fr)_280px]"
      >
        <StudioNavigation
          activeSection={activeSection}
          onSelectSection={handleSelectSection}
          sectionErrors={sectionErrors}
        />

        <div className="flex min-w-0 flex-col">
          <AgentIdentity
            name={draft.name}
            description={draft.description}
            onNameChange={(val) => {
              clearFieldError("name");
              setSaveNotice(null);
              setDraft((prev) => ({ ...prev, name: val }));
            }}
            onDescriptionChange={(val) => {
              clearFieldError("description");
              setSaveNotice(null);
              setDraft((prev) => ({ ...prev, description: val }));
            }}
            nameErrors={fieldErrors.name}
            descriptionErrors={fieldErrors.description}
          />

          <InstructionsEditor
            instructions={draft.instructions}
            onInstructionsChange={(val) => {
              clearFieldError("instructions");
              setSaveNotice(null);
              setDraft((prev) => ({ ...prev, instructions: val }));
            }}
            errors={fieldErrors.instructions}
          />

          <KnowledgeEditor
            knowledgeNotes={draft.knowledgeNotes}
            onKnowledgeNotesChange={(val) => {
              clearFieldError("knowledgeNotes");
              setSaveNotice(null);
              setDraft((prev) => ({ ...prev, knowledgeNotes: val }));
            }}
            hasStructuredStudentProfile={
              initialAgent?.hasStructuredStudentProfile ?? false
            }
            studentProfileSummary={
              initialAgent?.studentProfileSummary ?? null
            }
            errors={fieldErrors.knowledgeNotes}
          />

          <ModelConfiguration
            model={catalog.model}
            selectedModelId={draft.modelId}
            errors={fieldErrors.modelId}
          />

          <ToolSelector
            tools={catalog.tools}
            enabledTools={draft.enabledTools}
            onToggleTool={toggleTool}
            isScholarshipTemplate={isScholarshipTemplate}
            errors={fieldErrors.enabledTools}
          />

          <SkillSelector
            skills={catalog.skills}
            enabledSkills={draft.enabledSkills}
            onToggleSkill={toggleSkill}
            errors={fieldErrors.enabledSkills}
          />

          <OutputConfiguration
            outputFormat={draft.outputFormat}
            enabledTools={draft.enabledTools}
            onOutputFormatChange={(format) => {
              clearFieldError("outputFormat");
              setSaveNotice(null);
              setDraft((prev) => ({ ...prev, outputFormat: format }));
            }}
            onEnableRequiredTool={(toolId) => toggleTool(toolId, true)}
            isScholarshipTemplate={isScholarshipTemplate}
            errors={fieldErrors.outputFormat}
          />

          <SuccessCriteriaEditor
            criteria={draft.successCriteria}
            onCriteriaChange={(next) => {
              clearFieldError("successCriteria");
              setSaveNotice(null);
              setDraft((prev) => ({ ...prev, successCriteria: next }));
            }}
            isScholarshipTemplate={isScholarshipTemplate}
            errors={fieldErrors.successCriteria}
          />

          <PermissionsSummary templateId={templateId} />

          <ResourceLimits limits={catalog.resourceLimits} />
        </div>

        <div className="lg:col-span-2 xl:col-span-1">
          <AgentSummary
            mode={mode}
            name={draft.name}
            templateId={templateId}
            definitionVersion={definitionVersion}
            modelId={draft.modelId}
            outputFormat={draft.outputFormat}
            enabledTools={draft.enabledTools}
            enabledSkills={draft.enabledSkills}
            successCriteriaCount={draft.successCriteria.length}
            hasStructuredStudentProfile={
              initialAgent?.hasStructuredStudentProfile ?? false
            }
            isDirty={isDirty}
            isSaving={isSaving}
            onReset={handleReset}
            onCancel={handleCancel}
            onOpenWorkspace={mode === "edit" ? handleOpenWorkspace : undefined}
          />
        </div>
      </form>

      <UnsavedChangesDialog
        open={discardDialogOpen}
        onOpenChange={setDiscardDialogOpen}
        onConfirmDiscard={() => {
          setDiscardDialogOpen(false);
          router.push(pendingLeaveTarget);
        }}
      />
    </MotionStaggerGroup>
  );
}
