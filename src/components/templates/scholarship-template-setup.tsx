"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  CheckCircle2,
  FileSpreadsheet,
  GraduationCap,
  Loader2,
  ShieldCheck,
} from "lucide-react";
import {
  buildStudentProfilePayload,
  createEmptyProfileDraft,
  EDUCATION_LEVEL_LABELS,
  ScholarshipProfileForm,
  type ScholarshipProfileDraft,
} from "@/components/templates/scholarship-profile-form";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { MotionStaggerGroup } from "@/components/shared/motion-scope";
import { PageHeading } from "@/components/shared/page-heading";
import { MAX_AGENT_NAME_CHARS } from "@/lib/agents/configuration-schema";

export interface SerializableScholarshipTemplate {
  id: string;
  name: string;
  description: string;
  defaultModelId: string;
  enabledTools: readonly string[];
  enabledSkills: readonly string[];
}

export function ScholarshipTemplateSetup({
  template,
}: {
  template: SerializableScholarshipTemplate;
}) {
  const router = useRouter();
  const [agentName, setAgentName] = useState(template.name);
  const [profileDraft, setProfileDraft] = useState<ScholarshipProfileDraft>(
    createEmptyProfileDraft
  );
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSubmitting) return;

    setSubmitError(null);
    const trimmedName = agentName.trim();
    const nextErrors: Record<string, string[]> = {};

    if (!trimmedName) {
      nextErrors.name = ["Agent instance name is required."];
    }

    const serializedProfile = buildStudentProfilePayload(profileDraft);
    if (!serializedProfile.ok) {
      Object.assign(nextErrors, serializedProfile.fieldErrors);
    }

    if (Object.keys(nextErrors).length > 0 || !serializedProfile.ok) {
      setFieldErrors(nextErrors);
      const firstMessage =
        Object.values(nextErrors)[0]?.[0] ??
        "Complete the required student profile fields.";
      setSubmitError(firstMessage);
      return;
    }

    setFieldErrors({});
    setIsSubmitting(true);

    try {
      const response = await fetch(
        "/api/templates/scholarship-discovery/instantiate",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            name: trimmedName,
            studentProfile: serializedProfile.profile,
          }),
        }
      );

      const body = (await response.json().catch(() => null)) as {
        error?: string;
        fieldErrors?: Record<string, string[]>;
        agent?: { id: string };
      } | null;

      if (!response.ok || !body?.agent?.id) {
        if (body?.fieldErrors) {
          setFieldErrors(body.fieldErrors);
        }
        setSubmitError(
          body?.error ??
            `Unable to create scholarship agent (status ${response.status}).`
        );
        return;
      }

      router.push(`/studio/${body.agent.id}?saved=template`);
      router.refresh();
    } catch {
      setSubmitError(
        "Network error while creating your Scholarship Discovery Agent."
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <MotionStaggerGroup className="flex flex-col gap-6">
      <PageHeading
        title="Scholarship Discovery Template Setup"
        description="Configure a private Scholarship Discovery Agent with your student profile inside the Dynamic Harness."
        actions={
          <Link
            href="/templates"
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            Back to Templates
          </Link>
        }
      />

      {submitError ? (
        <Alert variant="destructive">
          <AlertCircle className="size-4" aria-hidden="true" />
          <AlertTitle>Unable to instantiate template</AlertTitle>
          <AlertDescription>{submitError}</AlertDescription>
        </Alert>
      ) : null}

      <form
        noValidate
        onSubmit={handleSubmit}
        className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]"
      >
        <div className="flex min-w-0 flex-col gap-5">
          <Card data-animate-item className="border border-border bg-card ring-0">
            <CardHeader className="border-b border-border pb-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <GraduationCap
                    className="size-4 text-primary-text"
                    aria-hidden="true"
                  />
                  <CardTitle className="text-base font-semibold text-foreground">
                    Agent Instance Name
                  </CardTitle>
                </div>
                <Badge variant="outline" className="font-mono text-xs">
                  {template.id}
                </Badge>
              </div>
              <CardDescription className="text-sm text-muted-foreground">
                Creates an isolated copy of the verified template in your current workspace.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-2 pt-5">
              <Label htmlFor="template-agent-name">
                Instance Name <span className="text-destructive">*</span>
              </Label>
              <Input
                id="template-agent-name"
                value={agentName}
                maxLength={MAX_AGENT_NAME_CHARS}
                onChange={(e) => {
                  setAgentName(e.target.value);
                  if (fieldErrors.name) {
                    setFieldErrors((prev) => {
                      const next = { ...prev };
                      delete next.name;
                      return next;
                    });
                  }
                }}
                aria-invalid={Boolean(fieldErrors.name)}
              />
              {fieldErrors.name ? (
                <p role="alert" className="text-xs text-destructive">
                  {fieldErrors.name[0]}
                </p>
              ) : null}
            </CardContent>
          </Card>

          <div data-animate-item>
            <ScholarshipProfileForm
              draft={profileDraft}
              onDraftChange={setProfileDraft}
              fieldErrors={fieldErrors}
            />
          </div>
        </div>

        <aside aria-label="Template blueprint summary" className="lg:sticky lg:top-20">
          <Card data-animate-item className="border border-border bg-card ring-0">
            <CardHeader className="border-b border-border pb-4">
              <CardTitle className="text-base font-semibold text-foreground">
                Template Summary
              </CardTitle>
              <CardDescription className="text-xs text-muted-foreground">
                Verified defaults applied at creation
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4 pt-5 text-xs">
              <dl className="divide-y divide-border border-y border-border">
                <div className="flex items-center justify-between gap-2 p-2.5">
                  <dt className="text-muted-foreground">Model</dt>
                  <dd className="font-mono text-foreground">
                    {template.defaultModelId}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2 p-2.5">
                  <dt className="text-muted-foreground">Output</dt>
                  <dd className="inline-flex items-center gap-1 text-foreground">
                    <FileSpreadsheet
                      className="size-3.5 text-primary-text"
                      aria-hidden="true"
                    />
                    <span>Excel (.xlsx)</span>
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2 p-2.5">
                  <dt className="text-muted-foreground">Target Country</dt>
                  <dd className="font-medium text-foreground">
                    {profileDraft.country.trim() || "Required"}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2 p-2.5">
                  <dt className="text-muted-foreground">Education Level</dt>
                  <dd className="font-medium text-foreground">
                    {EDUCATION_LEVEL_LABELS[profileDraft.educationLevel]}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2 p-2.5">
                  <dt className="text-muted-foreground">Household Income</dt>
                  <dd className="font-mono text-foreground">
                    {profileDraft.incomeProvided && profileDraft.incomeAmount
                      ? `${profileDraft.incomeCurrency} ${profileDraft.incomeAmount}`
                      : "Unknown"}
                  </dd>
                </div>
              </dl>

              <div className="flex flex-col gap-1.5">
                <p className="font-medium text-foreground">Authorized tools</p>
                <div className="flex flex-wrap gap-1.5">
                  {template.enabledTools.map((tool) => (
                    <Badge key={tool} variant="secondary" className="font-mono text-xs">
                      {tool}
                    </Badge>
                  ))}
                </div>
              </div>

              <ul className="flex flex-col gap-1.5 text-muted-foreground">
                <li className="flex items-center gap-2">
                  <CheckCircle2 className="size-3.5 shrink-0 text-success" aria-hidden="true" />
                  <span>Verified sources &amp; deadlines only</span>
                </li>
                <li className="flex items-center gap-2">
                  <ShieldCheck className="size-3.5 shrink-0 text-success" aria-hidden="true" />
                  <span>Non-destructive tools enforced</span>
                </li>
              </ul>
            </CardContent>
            <CardFooter className="flex flex-col gap-2 border-t border-border bg-transparent pt-4">
              <Button type="submit" disabled={isSubmitting} className="w-full">
                {isSubmitting ? (
                  <>
                    <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                    <span>Creating Scholarship Agent...</span>
                  </>
                ) : (
                  <span>Create Scholarship Agent</span>
                )}
              </Button>
              <p className="text-center text-xs text-muted-foreground">
                Opens in Agent Studio for inspection or further refinement.
              </p>
            </CardFooter>
          </Card>
        </aside>
      </form>
    </MotionStaggerGroup>
  );
}
