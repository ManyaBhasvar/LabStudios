"use client";

import { useState } from "react";
import { Lock, Plus, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  MAX_SUCCESS_CRITERIA_ITEMS,
  MAX_SUCCESS_CRITERION_CHARS,
} from "@/lib/agents/configuration-schema";
import { SCHOLARSHIP_DISCOVERY_SUCCESS_CRITERIA } from "@/templates/scholarship-discovery/success-criteria";

export function SuccessCriteriaEditor({
  criteria,
  onCriteriaChange,
  isScholarshipTemplate,
  errors,
}: {
  criteria: string[];
  onCriteriaChange: (next: string[]) => void;
  isScholarshipTemplate: boolean;
  errors?: string[];
}) {
  const [draftCriterion, setDraftCriterion] = useState("");
  const [draftError, setDraftError] = useState<string | null>(null);
  const hasError = Boolean(errors && errors.length > 0);
  const atMaxCount = criteria.length >= MAX_SUCCESS_CRITERIA_ITEMS;

  function handleAddCriterion() {
    const trimmed = draftCriterion.trim();
    if (!trimmed) {
      setDraftError("Enter a non-empty criterion before adding.");
      return;
    }
    if (trimmed.length > MAX_SUCCESS_CRITERION_CHARS) {
      setDraftError(
        `Each criterion must be at most ${MAX_SUCCESS_CRITERION_CHARS} characters.`
      );
      return;
    }
    if (atMaxCount) {
      setDraftError(
        `At most ${MAX_SUCCESS_CRITERIA_ITEMS} success criteria are allowed.`
      );
      return;
    }
    if (criteria.includes(trimmed)) {
      setDraftError("That criterion is already included.");
      return;
    }

    onCriteriaChange([...criteria, trimmed]);
    setDraftCriterion("");
    setDraftError(null);
  }

  function handleRemoveCriterion(index: number) {
    const item = criteria[index];
    if (
      isScholarshipTemplate &&
      (SCHOLARSHIP_DISCOVERY_SUCCESS_CRITERIA as readonly string[]).includes(
        item
      )
    ) {
      return;
    }
    onCriteriaChange(criteria.filter((_, idx) => idx !== index));
  }

  return (
    <section
      id="section-criteria"
      data-animate-item
      aria-labelledby="heading-criteria"
      className="scroll-mt-24 flex flex-col gap-4 border-t border-border py-8"
    >
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2
            id="heading-criteria"
            className="text-base font-semibold text-foreground"
          >
            Success Criteria
          </h2>
          <span className="font-mono text-xs text-muted-foreground">
            {criteria.length} / {MAX_SUCCESS_CRITERIA_ITEMS} items
          </span>
        </div>
        <p className="max-w-[70ch] text-sm text-muted-foreground">
          Observable completion gates checked by the Evidence-Based Verification Engine before a run can finish.
        </p>
      </div>
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <Label htmlFor="new-success-criterion">Add verification criterion</Label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              id="new-success-criterion"
              value={draftCriterion}
              maxLength={MAX_SUCCESS_CRITERION_CHARS}
              placeholder="e.g. Include official provider URLs and verified deadline dates"
              disabled={atMaxCount}
              onChange={(event) => {
                setDraftCriterion(event.target.value);
                if (draftError) setDraftError(null);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  handleAddCriterion();
                }
              }}
              aria-describedby="new-success-criterion-help"
            />
            <Button
              type="button"
              variant="secondary"
              disabled={atMaxCount}
              onClick={handleAddCriterion}
              className="shrink-0"
            >
              <Plus className="size-4" aria-hidden="true" />
              <span>Add Criterion</span>
            </Button>
          </div>
          {draftError ? (
            <p role="alert" className="text-xs text-destructive">
              {draftError}
            </p>
          ) : (
            <p
              id="new-success-criterion-help"
              className="text-xs text-muted-foreground"
            >
              Optional custom checkpoints evaluated alongside evidence retrieval and artifact checks.
            </p>
          )}
        </div>

        {criteria.length > 0 ? (
          <ul className="divide-y divide-border rounded-lg border border-border bg-card">
            {criteria.map((criterion, index) => {
              const isTemplateLocked =
                isScholarshipTemplate &&
                (
                  SCHOLARSHIP_DISCOVERY_SUCCESS_CRITERIA as readonly string[]
                ).includes(criterion);

              return (
                <li
                  key={`${index}-${criterion}`}
                  className="flex items-start justify-between gap-3 p-3.5 text-sm"
                >
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="leading-relaxed text-foreground">
                      {criterion}
                    </span>
                    {isTemplateLocked ? (
                      <Badge variant="outline" className="w-fit text-xs">
                        <Lock className="size-3" aria-hidden="true" />
                        <span>Mandatory template criterion</span>
                      </Badge>
                    ) : null}
                  </div>
                  {!isTemplateLocked ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Remove criterion: ${criterion}`}
                      onClick={() => handleRemoveCriterion(index)}
                      className="shrink-0 text-muted-foreground hover:text-destructive"
                    >
                      <X className="size-4" aria-hidden="true" />
                    </Button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="rounded-lg border border-dashed border-border bg-background/40 p-4 text-xs text-muted-foreground">
            No custom criteria added yet. Platform artifact and evidence verification rules still apply automatically.
          </div>
        )}

        {hasError ? (
          <p role="alert" className="text-xs text-destructive">
            {errors![0]}
          </p>
        ) : null}
      </div>
    </section>
  );
}
