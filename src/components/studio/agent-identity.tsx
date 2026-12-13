"use client";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  MAX_AGENT_DESCRIPTION_CHARS,
  MAX_AGENT_NAME_CHARS,
} from "@/lib/agents/configuration-schema";

export function AgentIdentity({
  name,
  description,
  onNameChange,
  onDescriptionChange,
  nameErrors,
  descriptionErrors,
}: {
  name: string;
  description: string;
  onNameChange: (value: string) => void;
  onDescriptionChange: (value: string) => void;
  nameErrors?: string[];
  descriptionErrors?: string[];
}) {
  const hasNameError = Boolean(nameErrors && nameErrors.length > 0);
  const hasDescriptionError = Boolean(
    descriptionErrors && descriptionErrors.length > 0
  );

  return (
    <section
      id="section-identity"
      data-animate-item
      aria-labelledby="heading-identity"
      className="scroll-mt-24 flex flex-col gap-5 pb-8"
    >
      <div className="flex flex-col gap-1">
        <h2
          id="heading-identity"
          className="text-base font-semibold text-foreground"
        >
          Identity
        </h2>
        <p className="max-w-[70ch] text-sm text-muted-foreground">
          Give your specialized agent a clear, recognizable name and purpose.
        </p>
      </div>
      <div className="flex flex-col gap-5">
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <Label id="agent-name-label" htmlFor="agent-name">
              Agent Name{" "}
              <span className="text-destructive" aria-hidden="true">
                *
              </span>
            </Label>
            <span
              aria-hidden="true"
              className="font-mono text-xs text-muted-foreground"
            >
              {name.length} / {MAX_AGENT_NAME_CHARS}
            </span>
          </div>
          <Input
            id="agent-name"
            name="name"
            aria-labelledby="agent-name-label"
            value={name}
            maxLength={MAX_AGENT_NAME_CHARS}
            placeholder="e.g. Course Research Assistant"
            onChange={(event) => onNameChange(event.target.value)}
            aria-invalid={hasNameError}
            aria-describedby={hasNameError ? "agent-name-error" : "agent-name-help"}
          />
          {hasNameError ? (
            <p id="agent-name-error" role="alert" className="text-xs text-destructive">
              {nameErrors![0]}
            </p>
          ) : (
            <p id="agent-name-help" className="text-xs text-muted-foreground">
              Required. Displayed across your workspace library and run logs.
            </p>
          )}
        </div>

        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <Label id="agent-description-label" htmlFor="agent-description">
              Description
            </Label>
            <span
              aria-hidden="true"
              className="font-mono text-xs text-muted-foreground"
            >
              {description.length} / {MAX_AGENT_DESCRIPTION_CHARS}
            </span>
          </div>
          <Textarea
            id="agent-description"
            name="description"
            aria-labelledby="agent-description-label"
            rows={3}
            value={description}
            maxLength={MAX_AGENT_DESCRIPTION_CHARS}
            placeholder="Describe what task this agent automates and who it is built for."
            onChange={(event) => onDescriptionChange(event.target.value)}
            aria-invalid={hasDescriptionError}
            aria-describedby={
              hasDescriptionError
                ? "agent-description-error"
                : "agent-description-help"
            }
          />
          {hasDescriptionError ? (
            <p
              id="agent-description-error"
              role="alert"
              className="text-xs text-destructive"
            >
              {descriptionErrors![0]}
            </p>
          ) : (
            <p id="agent-description-help" className="text-xs text-muted-foreground">
              Concise summary shown in My Agents and on the Workspace Dashboard.
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
