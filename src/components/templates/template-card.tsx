import Link from "next/link";
import {
  ArrowRight,
  CheckCircle2,
  FileSpreadsheet,
  GraduationCap,
  ShieldCheck,
  Wrench,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import type { AgentTemplateDefinition } from "@/templates/scholarship-discovery/template";

const TEMPLATE_CAPABILITIES = [
  "Live web research",
  "Source extraction",
  "Eligibility matching",
  "Evidence verification",
  "Excel output",
] as const;

export function TemplateCard({
  template,
}: {
  template: AgentTemplateDefinition;
}) {
  return (
    <div
      data-animate-item
      className="flex flex-col gap-5 bg-accent/35 p-5 lg:p-6"
    >
      <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <GraduationCap
              className="size-4 text-primary-text"
              strokeWidth={1.5}
              aria-hidden="true"
            />
            <h2 className="text-[15px] font-semibold leading-[22px] tracking-[-0.01em] text-foreground">
              {template.name}
            </h2>
            <Badge
              variant="outline"
              className="h-5 rounded-md bg-secondary font-mono text-[11px] text-muted-foreground"
            >
              {template.id}
            </Badge>
            <Badge
              variant="outline"
              className="h-5 gap-1.5 rounded-full border-border bg-secondary px-2 text-xs font-medium text-foreground"
            >
              <span className="size-1.5 rounded-full bg-indigo" aria-hidden="true" />
              <span>Verified Template</span>
            </Badge>
          </div>
          <p className="max-w-3xl text-[13px] leading-[18px] text-muted-foreground">
            {template.description}
          </p>
        </div>

        <Link
          href={`/templates/${template.id}`}
          className={buttonVariants({ variant: "default", size: "default" })}
        >
          <span>Use Template</span>
          <ArrowRight data-icon="inline-end" strokeWidth={1.5} aria-hidden="true" />
        </Link>
      </div>

      <div className="grid gap-5 border-t border-border pt-4 md:grid-cols-2">
        <div className="flex flex-col gap-2">
          <p className="text-xs font-medium text-foreground">Core capabilities</p>
          <ul className="grid gap-1.5 text-[13px] text-muted-foreground">
            {TEMPLATE_CAPABILITIES.map((cap) => (
              <li key={cap} className="flex items-center gap-2">
                <CheckCircle2
                  className="size-3.5 shrink-0 text-status-verified"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
                <span>{cap}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="flex flex-col gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 inline-flex items-center gap-1 font-medium text-foreground">
              <Wrench className="size-3.5 text-muted-foreground" strokeWidth={1.5} aria-hidden="true" />
              <span>Tools:</span>
            </span>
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

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 inline-flex items-center gap-1 font-medium text-foreground">
              <ShieldCheck className="size-3.5 text-muted-foreground" strokeWidth={1.5} aria-hidden="true" />
              <span>Skills:</span>
            </span>
            {template.enabledSkills.map((skill) => (
              <Badge
                key={skill}
                variant="outline"
                className="rounded-md bg-secondary font-mono text-[11px] text-muted-foreground"
              >
                {skill}
              </Badge>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2.5 text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <FileSpreadsheet className="size-3.5 text-primary-text" strokeWidth={1.5} aria-hidden="true" />
              <span>
                Output:{" "}
                <code className="font-mono text-foreground">
                  scholarship-discovery-results.xlsx
                </code>
              </span>
            </span>
            <span className="font-mono tabular-nums">
              Max {template.defaultBudgetLimits.maxSteps} steps ·{" "}
              {template.defaultBudgetLimits.maxSearches} searches
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
