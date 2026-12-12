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
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
    <Card
      data-animate-item
      className="border border-border bg-card ring-0"
    >
      <CardHeader className="gap-3 border-b border-border pb-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <GraduationCap className="size-4 text-primary-text" aria-hidden="true" />
            <CardTitle className="text-lg font-semibold text-foreground">
              {template.name}
            </CardTitle>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" className="font-mono text-xs">
              {template.id}
            </Badge>
            <Badge
              variant="outline"
              className="border-primary/45 bg-primary/15 text-primary-text"
            >
              Verified Template
            </Badge>
          </div>
        </div>
        <CardDescription className="max-w-3xl text-sm leading-relaxed text-muted-foreground">
          {template.description}
        </CardDescription>
      </CardHeader>

      <CardContent className="grid gap-6 pt-5 md:grid-cols-2">
        <div className="flex flex-col gap-3">
          <p className="text-xs font-medium text-foreground">
            Core capabilities
          </p>
          <ul className="grid gap-2 text-sm text-muted-foreground">
            {TEMPLATE_CAPABILITIES.map((cap) => (
              <li key={cap} className="flex items-center gap-2">
                <CheckCircle2
                  className="size-4 shrink-0 text-success"
                  aria-hidden="true"
                />
                <span>{cap}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="flex flex-col gap-4 text-xs">
          <div className="flex flex-col gap-1.5">
            <p className="flex items-center gap-1.5 font-medium text-foreground">
              <Wrench className="size-3.5 text-muted-foreground" aria-hidden="true" />
              <span>Authorized read & generation tools</span>
            </p>
            <div className="flex flex-wrap gap-1.5">
              {template.enabledTools.map((tool) => (
                <Badge key={tool} variant="secondary" className="font-mono text-xs">
                  {tool}
                </Badge>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <p className="flex items-center gap-1.5 font-medium text-foreground">
              <ShieldCheck className="size-3.5 text-muted-foreground" aria-hidden="true" />
              <span>Runtime skills & safety bounds</span>
            </p>
            <div className="flex flex-wrap gap-1.5">
              {template.enabledSkills.map((skill) => (
                <Badge key={skill} variant="outline" className="font-mono text-xs">
                  {skill}
                </Badge>
              ))}
            </div>
            <p className="text-muted-foreground">
              Non-destructive permissions enforced; max {template.defaultBudgetLimits.maxSteps} steps and{" "}
              {template.defaultBudgetLimits.maxSearches} searches per run.
            </p>
          </div>
        </div>
      </CardContent>

      <CardFooter className="flex-col items-start justify-between gap-3 border-t border-border bg-muted/30 sm:flex-row sm:items-center">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <FileSpreadsheet className="size-4 text-primary-text" aria-hidden="true" />
          <span>
            Deliverable: <code className="font-mono text-foreground">scholarship-discovery-results.xlsx</code>{" "}
            (Shortlist, Eligibility Analysis, Sources & Verification)
          </span>
        </div>
        <Link
          href={`/templates/${template.id}`}
          className={buttonVariants({ variant: "default", size: "sm" })}
        >
          <span>Use Template</span>
          <ArrowRight data-icon="inline-end" aria-hidden="true" />
        </Link>
      </CardFooter>
    </Card>
  );
}
