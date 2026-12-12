import Link from "next/link";
import { ArrowRight, Check, FileSpreadsheet, GraduationCap } from "lucide-react";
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
    <aside aria-label="Featured agent template">
      <Card className="border border-primary/30 bg-card ring-0">
        <CardHeader className="gap-2.5 border-b border-border pb-4">
          <div className="flex items-center justify-between gap-2">
            <Badge
              variant="outline"
              className="border-primary/45 bg-primary/15 text-primary-text"
            >
              Flagship Template
            </Badge>
            <GraduationCap className="size-4 text-primary-text" aria-hidden="true" />
          </div>
          <CardTitle className="text-base font-semibold text-foreground">
            {template.name}
          </CardTitle>
          <CardDescription className="leading-relaxed text-muted-foreground">
            Discover relevant scholarship opportunities, evaluate documented
            eligibility requirements, verify application information, and
            generate a structured Excel workbook.
          </CardDescription>
        </CardHeader>

        <CardContent className="flex flex-col gap-4 pt-4 text-xs">
          <div className="flex flex-col gap-2">
            <p className="font-medium text-foreground">Verified capabilities</p>
            <ul className="flex flex-col gap-1.5 text-muted-foreground">
              {FEATURED_HIGHLIGHTS.map((item) => (
                <li key={item} className="flex items-start gap-2">
                  <Check
                    className="mt-0.5 size-3.5 shrink-0 text-success"
                    aria-hidden="true"
                  />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="flex flex-col gap-1.5 border-t border-border pt-3">
            <div className="flex items-center justify-between gap-2 text-foreground">
              <span className="font-medium">Expected deliverable</span>
              <span className="inline-flex items-center gap-1 font-mono text-muted-foreground">
                <FileSpreadsheet className="size-3.5" aria-hidden="true" />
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
                <Badge key={tool} variant="secondary" className="font-mono text-xs">
                  {tool}
                </Badge>
              ))}
            </div>
          </div>
        </CardContent>

        <CardFooter className="justify-between border-t border-border bg-muted/30">
          <span className="text-xs text-muted-foreground">
            Runs on shared Dynamic Harness
          </span>
          <Link
            href={`/templates/${template.id}`}
            className={buttonVariants({ variant: "default", size: "sm" })}
          >
            <span>Use Template</span>
            <ArrowRight data-icon="inline-end" aria-hidden="true" />
          </Link>
        </CardFooter>
      </Card>
    </aside>
  );
}
