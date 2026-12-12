"use client";

import { GraduationCap } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { MAX_AGENT_KNOWLEDGE_CHARS } from "@/lib/agents/configuration-schema";

function formatProfileEntry(key: string, value: unknown): string {
  if (value === null || value === undefined || value === "unknown") {
    return "Unknown (not specified)";
  }
  if (value === "not_provided") {
    return "Not provided (kept unknown)";
  }
  if (Array.isArray(value)) return value.join(", ");
  if (typeof value === "object") {
    const obj = value as Record<string, unknown>;
    if ("value" in obj && "scale" in obj) {
      return `${obj.value} (${obj.scale})`;
    }
    if ("amount" in obj && "currency" in obj) {
      return `${obj.currency} ${obj.amount} (${obj.period ?? "annual"})`;
    }
    return JSON.stringify(obj);
  }
  return String(value);
}

const PROFILE_FIELD_LABELS: Record<string, string> = {
  country: "Country",
  stateOrRegion: "State / Region",
  educationLevel: "Education Level",
  academicYearOrClass: "Class / Year",
  streamOrMajor: "Stream / Major",
  intendedFieldOfStudy: "Target Field",
  academicScore: "Academic Marks / GPA",
  citizenshipOrResidency: "Citizenship / Residency",
  studyDestination: "Study Destination",
  scholarshipScope: "Scope",
  scholarshipTypes: "Preferred Types",
  householdIncome: "Household Income",
};

export function KnowledgeEditor({
  knowledgeNotes,
  onKnowledgeNotesChange,
  hasStructuredStudentProfile,
  studentProfileSummary,
  errors,
}: {
  knowledgeNotes: string;
  onKnowledgeNotesChange: (value: string) => void;
  hasStructuredStudentProfile: boolean;
  studentProfileSummary: Record<string, unknown> | null;
  errors?: string[];
}) {
  const hasError = Boolean(errors && errors.length > 0);
  const summaryEntries = studentProfileSummary
    ? Object.entries(studentProfileSummary).filter(
        ([key]) => key in PROFILE_FIELD_LABELS
      )
    : [];

  return (
    <section
      id="section-knowledge"
      data-animate-item
      aria-labelledby="heading-knowledge"
      className="scroll-mt-24 flex flex-col gap-5 border-t border-border py-8"
    >
      <div className="flex flex-col gap-1">
        <h2
          id="heading-knowledge"
          className="text-base font-semibold text-foreground"
        >
          Knowledge
        </h2>
        <p className="max-w-[70ch] text-sm text-muted-foreground">
          Domain constraints, trusted reference notes, or background requirements accessible via the read_knowledge tool.
        </p>
      </div>
      <div className="flex flex-col gap-5">
        {hasStructuredStudentProfile && summaryEntries.length > 0 ? (
          <div className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <GraduationCap
                  className="size-4 text-primary-text"
                  aria-hidden="true"
                />
                <p className="text-xs font-medium text-foreground">
                  Structured Student Profile Context
                </p>
              </div>
              <Badge variant="outline" className="text-xs">
                Preserved automatically
              </Badge>
            </div>
            <dl className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
              {summaryEntries.map(([key, val]) => (
                <div key={key} className="flex flex-col gap-0.5 text-xs">
                  <dt className="text-muted-foreground">
                    {PROFILE_FIELD_LABELS[key] ?? key}
                  </dt>
                  <dd className="font-medium text-foreground">
                    {formatProfileEntry(key, val)}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        ) : null}

        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="agent-knowledge">Additional Knowledge Notes</Label>
            <span className="font-mono text-xs text-muted-foreground">
              {knowledgeNotes.length.toLocaleString("en-US")} /{" "}
              {MAX_AGENT_KNOWLEDGE_CHARS.toLocaleString("en-US")}
            </span>
          </div>
          <Textarea
            id="agent-knowledge"
            name="knowledgeNotes"
            rows={6}
            value={knowledgeNotes}
            maxLength={MAX_AGENT_KNOWLEDGE_CHARS}
            placeholder="Add specific constraints, preferences, exclusions, or domain notes for your agent."
            onChange={(event) => onKnowledgeNotesChange(event.target.value)}
            aria-invalid={hasError}
            aria-describedby={
              hasError ? "agent-knowledge-error" : "agent-knowledge-help"
            }
          />
          {hasError ? (
            <p
              id="agent-knowledge-error"
              role="alert"
              className="text-xs text-destructive"
            >
              {errors![0]}
            </p>
          ) : (
            <p id="agent-knowledge-help" className="text-xs text-muted-foreground">
              Do not enter passwords, government IDs, or private API keys into agent knowledge.
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
