import Link from "next/link";
import { ArrowRight, Check, FileSpreadsheet, GraduationCap } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import type { AgentTemplateDefinition } from "@/templates/scholarship-discovery/template";

const FEATURED_HIGHLIGHTS = [
  "Live public portal & scheme discovery",
  "Primary webpage reading & excerpt checks",
  "Deterministic eligibility & deadline evaluation",
  "Three-sheet verified Excel workbook output",
] as const;

export function FeaturedTemplate({
  template,
}: {
  template: AgentTemplateDefinition;
}) {
  return (
    <aside
      aria-label="Featured agent template"
      className="flex flex-col gap-4 rounded-lg border border-border bg-card p-5"
    >
      <div className="flex flex-col gap-2 border-b border-border pb-4">
        <div className="flex items-center justify-between gap-2">
          <Badge
            variant="outline"
            className="h-6 gap-1.5 rounded-full border-border bg-secondary px-2.5 text-xs font-medium text-foreground"
          >
            <span className="size-1.5 rounded-full bg-indigo" aria-hidden="true" />
            <span>Flagship Template</span>
          </Badge>
          <GraduationCap
            className="size-4 text-primary-text"
            strokeWidth={1.5}
            aria-hidden="true"
          />
        </div>
        <h2 className="text-[15px] font-semibold leading-[22px] tracking-[-0.01em] text-foreground">
          {template.name}
        </h2>
        <p className="text-[13px] leading-[18px] text-muted-foreground">
          Discover relevant scholarship opportunities, evaluate documented
          eligibility requirements, verify application information, and
          generate a structured Excel workbook.
        </p>
      </div>

      <div className="flex flex-col gap-3 text-xs">
        <p className="font-medium text-foreground">Verified capabilities</p>
        <ul className="flex flex-col gap-1.5 text-muted-foreground">
          {FEATURED_HIGHLIGHTS.map((item) => (
            <li key={item} className="flex items-start gap-2">
              <Check
                className="mt-0.5 size-3.5 shrink-0 text-status-verified"
                strokeWidth={1.5}
                aria-hidden="true"
              />
              <span>{item}</span>
            </li>
          ))}
        </ul>

        <div className="flex flex-col gap-1 border-t border-border pt-3">
          <div className="flex items-center justify-between gap-2 text-foreground">
            <span className="font-medium">Expected deliverable</span>
            <span className="inline-flex items-center gap-1 font-mono text-muted-foreground">
              <FileSpreadsheet className="size-3.5" strokeWidth={1.5} aria-hidden="true" />
              <span>.xlsx (3 sheets)</span>
            </span>
          </div>
          <p className="text-muted-foreground">
            Accepts structured non-PII academic profiles and preserves missing
            fields as unknown rather than guaranteeing eligibility.
          </p>
        </div>

        <div className="flex flex-col gap-1.5">
          <p className="font-medium text-foreground">Enabled tools & skills</p>
          <div className="flex flex-wrap gap-1.5">
            {template.enabledTools.map((tool) => (
              <Badge
                key={tool}
                variant="outline"
                className="rounded-md bg-secondary font-mono text-[11px] text-muted-foreground"
              >
                {tool}
              </Badge>
            ))}
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-border pt-3">
        <span className="text-xs text-muted-foreground">
          Shared Dynamic Harness
        </span>
        <Link
          href={`/templates/${template.id}`}
          className={buttonVariants({ variant: "default", size: "default" })}
        >
          <span>Use Template</span>
          <ArrowRight data-icon="inline-end" strokeWidth={1.5} aria-hidden="true" />
        </Link>
      </div>
    </aside>
  );
}
