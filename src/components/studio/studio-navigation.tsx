"use client";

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
      className="lg:sticky lg:top-16"
    >
      <ul className="flex flex-wrap gap-1 lg:flex-col">
        {STUDIO_SECTIONS.map((section) => {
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
                  "relative flex h-8 items-center justify-between gap-2 rounded-md px-2.5 text-[13px] font-medium transition-colors duration-[var(--duration-state)] ease-[var(--ease-state)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  isActive
                    ? "bg-accent text-accent-foreground"
                    : "text-muted-foreground hover:bg-secondary hover:text-foreground"
                )}
              >
                {isActive ? (
                  <span
                    aria-hidden="true"
                    className="absolute left-0 top-1.5 bottom-1.5 hidden w-0.5 rounded-full bg-indigo lg:block"
                  />
                ) : null}
                <span>{section.label}</span>
                {hasError ? (
                  <span
                    className="size-1.5 shrink-0 rounded-full bg-status-failed"
                    aria-label={`${section.label} has validation issues`}
                  />
                ) : null}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
