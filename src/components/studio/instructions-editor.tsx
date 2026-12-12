"use client";

import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { MAX_AGENT_INSTRUCTIONS_CHARS } from "@/lib/agents/configuration-schema";

export function InstructionsEditor({
  instructions,
  onInstructionsChange,
  errors,
}: {
  instructions: string;
  onInstructionsChange: (value: string) => void;
  errors?: string[];
}) {
  const hasError = Boolean(errors && errors.length > 0);

  return (
    <section
      id="section-instructions"
      data-animate-item
      aria-labelledby="heading-instructions"
      className="scroll-mt-24 flex flex-col gap-4 border-t border-border py-8"
    >
      <div className="flex flex-col gap-1">
        <h2
          id="heading-instructions"
          className="text-base font-semibold text-foreground"
        >
          Instructions
        </h2>
        <p className="max-w-[70ch] text-sm text-muted-foreground">
          Operational rules guiding how this agent researches, verifies facts, and formats deliverables inside the Dynamic Harness.
        </p>
      </div>
      <div className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor="agent-instructions">System Instructions (Plain Text)</Label>
          <span className="font-mono text-xs text-muted-foreground">
            {instructions.length.toLocaleString("en-US")} /{" "}
            {MAX_AGENT_INSTRUCTIONS_CHARS.toLocaleString("en-US")}
          </span>
        </div>
        <Textarea
          id="agent-instructions"
          name="instructions"
          rows={7}
          value={instructions}
          maxLength={MAX_AGENT_INSTRUCTIONS_CHARS}
          placeholder="Specify search scope, inclusion criteria, citation expectations, and deliverable structure."
          onChange={(event) => onInstructionsChange(event.target.value)}
          aria-invalid={hasError}
          aria-describedby={
            hasError ? "agent-instructions-error" : "agent-instructions-help"
          }
        />
        {hasError ? (
          <p
            id="agent-instructions-error"
            role="alert"
            className="text-xs text-destructive"
          >
            {errors![0]}
          </p>
        ) : (
          <p id="agent-instructions-help" className="text-xs text-muted-foreground">
            Saved as plain task directives. Agents cannot use instructions to bypass safety verification or tool restrictions.
          </p>
        )}
      </div>
    </section>
  );
}
