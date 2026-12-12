"use client";

import { Info } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import type {
  StudioSkillDescriptor,
  StudioSkillId,
} from "@/lib/agents/configuration-schema";
import { cn } from "@/lib/utils";

export function SkillSelector({
  skills,
  enabledSkills,
  onToggleSkill,
  errors,
}: {
  skills: StudioSkillDescriptor[];
  enabledSkills: StudioSkillId[];
  onToggleSkill: (skillId: StudioSkillId, enabled: boolean) => void;
  errors?: string[];
}) {
  const hasError = Boolean(errors && errors.length > 0);

  return (
    <section
      id="section-skills"
      data-animate-item
      aria-labelledby="heading-skills"
      className="scroll-mt-24 flex flex-col gap-4 border-t border-border py-8"
    >
      <div className="flex flex-col gap-1">
        <h2
          id="heading-skills"
          className="text-base font-semibold text-foreground"
        >
          Skills
        </h2>
        <p className="max-w-[70ch] text-sm text-muted-foreground">
          Trusted runtime guidance packs compiled by the Dynamic Harness when relevant to the active execution stage.
        </p>
      </div>
      <div className="flex flex-col gap-4">
        <Alert className="border-border bg-card">
          <Info className="size-4 text-primary-text" aria-hidden="true" />
          <AlertDescription className="text-xs text-muted-foreground">
            Enabling a skill supplies curated workflow guidance only and{" "}
            <strong className="font-medium text-foreground">
              does not automatically grant tools
            </strong>
            . Authorize required tools explicitly in the Tools section above.
          </AlertDescription>
        </Alert>

        <div className="divide-y divide-border rounded-lg border border-border bg-card">
          {skills.map((skill) => {
            const isChecked = enabledSkills.includes(skill.id);
            const inputId = `skill-${skill.id}`;

            return (
              <div
                key={skill.id}
                className={cn(
                  "flex items-start gap-3 p-4 transition-colors",
                  isChecked && "bg-primary/5"
                )}
              >
                <Checkbox
                  id={inputId}
                  checked={isChecked}
                  onCheckedChange={(checked) =>
                    onToggleSkill(skill.id, Boolean(checked))
                  }
                  aria-describedby={`${inputId}-desc`}
                  className="mt-0.5"
                />
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label
                      htmlFor={inputId}
                      className="cursor-pointer text-sm font-medium text-foreground"
                    >
                      {skill.name}
                    </label>
                    <Badge variant="outline" className="font-mono text-xs">
                      {skill.id}
                    </Badge>
                  </div>
                  <p
                    id={`${inputId}-desc`}
                    className="text-xs leading-relaxed text-muted-foreground"
                  >
                    {skill.description}
                  </p>
                  {skill.recommendedTools.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-xs">
                      <span className="text-muted-foreground">
                        Recommended tools:
                      </span>
                      {skill.recommendedTools.map((toolId) => (
                        <Badge
                          key={toolId}
                          variant="secondary"
                          className="font-mono text-xs"
                        >
                          {toolId}
                        </Badge>
                      ))}
                    </div>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>

        {hasError ? (
          <p role="alert" className="text-xs text-destructive">
            {errors![0]}
          </p>
        ) : null}
      </div>
    </section>
  );
}
