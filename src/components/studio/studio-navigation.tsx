"use client";

import { AlertCircle } from "lucide-react";
import { cn } from "@/lib/utils";

export interface StudioSectionItem {
  id: string;
  label: string;
}

export const STUDIO_SECTIONS: readonly StudioSectionItem[] = [
  { id: "identity", label: "Identity" },
  { id: "instructions", label: "Instructions" },
  { id: "knowledge", label: "Knowledge" },
  { id: "model", label: "Model" },
  { id: "tools", label: "Tools" },
  { id: "skills", label: "Skills" },
  { id: "output", label: "Output" },
  { id: "criteria", label: "Success Criteria" },
  { id: "permissions", label: "Permissions" },
  { id: "resources", label: "Resources" },
] as const;

export function StudioNavigation({
  activeSection,
  onSelectSection,
  sectionErrors,
}: {
  activeSection: string;
  onSelectSection: (sectionId: string) => void;
  sectionErrors: Record<string, boolean>;
}) {
  return (
    <nav
      aria-label="Agent configuration sections"
      className="lg:sticky lg:top-20"
    >
      <div className="rounded-lg border border-border bg-card p-2">
        <p className="px-2.5 pb-2 pt-1 text-xs font-medium text-muted-foreground">
          Configuration sections
        </p>
        <ul className="flex flex-wrap gap-1 lg:flex-col">
          {STUDIO_SECTIONS.map((section, index) => {
            const isActive = activeSection === section.id;
            const hasError = Boolean(sectionErrors[section.id]);

            return (
              <li key={section.id}>
                <a
                  href={`#section-${section.id}`}
                  onClick={(event) => {
                    event.preventDefault();
                    onSelectSection(section.id);
                  }}
                  aria-current={isActive ? "location" : undefined}
                  className={cn(
                    "flex items-center justify-between gap-2 rounded-md px-2.5 py-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    isActive
                      ? "bg-primary/15 text-primary-text"
                      : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                  )}
                >
                  <span className="flex items-center gap-2">
                    <span className="font-mono text-xs text-muted-foreground/80">
                      {String(index + 1).padStart(2, "0")}
                    </span>
                    <span>{section.label}</span>
                  </span>
                  {hasError ? (
                    <AlertCircle
                      className="size-3.5 shrink-0 text-destructive"
                      aria-label={`${section.label} has validation issues`}
                    />
                  ) : null}
                </a>
              </li>
            );
          })}
        </ul>
      </div>
    </nav>
  );
}
