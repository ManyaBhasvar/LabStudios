"use client";

import { Cpu } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { StudioModelDescriptor } from "@/lib/agents/configuration-schema";

export function ModelConfiguration({
  model,
  selectedModelId,
  errors,
}: {
  model: StudioModelDescriptor;
  selectedModelId: string;
  errors?: string[];
}) {
  const hasError = Boolean(errors && errors.length > 0);
  const isMismatch = selectedModelId !== model.modelId;

  return (
    <section
      id="section-model"
      data-animate-item
      aria-labelledby="heading-model"
      className="scroll-mt-24 flex flex-col gap-4 border-t border-border py-8"
    >
      <div className="flex flex-col gap-1">
        <h2
          id="heading-model"
          className="text-base font-semibold text-foreground"
        >
          Model
        </h2>
        <p className="max-w-[70ch] text-sm text-muted-foreground">
          Verified AI model executed through the server-side Unified AI Gateway.
        </p>
      </div>
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card p-4">
          <div className="flex items-center gap-3">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-md border border-border bg-muted/60 text-primary-text">
              <Cpu className="size-4" aria-hidden="true" />
            </div>
            <div className="flex flex-col gap-0.5">
              <p className="text-sm font-medium text-foreground">{model.label}</p>
              <p className="text-xs text-muted-foreground">
                Provider: <span className="capitalize">{model.provider}</span> • Active ID:{" "}
                <span className="font-mono text-foreground">{selectedModelId}</span>
              </p>
            </div>
          </div>
          <Badge
            variant="outline"
            className="border-primary/45 bg-primary/15 text-primary-text"
          >
            Configured & Verified
          </Badge>
        </div>

        {isMismatch ? (
          <p className="text-xs text-warning">
            This agent references model <span className="font-mono">{selectedModelId}</span>, while the environment is configured for{" "}
            <span className="font-mono">{model.modelId}</span>.
          </p>
        ) : (
          <p className="text-xs text-muted-foreground">
            Only verified server-configured Gemini models can be attached to agents. Structured tool-calling decisions and token accounting remain server-managed.
          </p>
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
