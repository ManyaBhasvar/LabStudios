import Link from "next/link";
import { ArrowRight, GraduationCap, ShieldCheck, Workflow } from "lucide-react";
import { ThemeToggle } from "@/components/layout/theme-toggle";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { APP_IDENTITY } from "@/lib/app-config";

const PILLARS = [
  {
    title: "Dynamic AI Agent Studio",
    description:
      "No-code workspace to define, customize, persist, and launch specialized task-completion agents.",
    icon: Workflow,
  },
  {
    title: "Dynamic AI Harness",
    description:
      "Shared execution engine with adaptive context, dynamic tool selection, loop prevention, recovery, checkpoints, and verification.",
    icon: ShieldCheck,
  },
  {
    title: "Scholarship Discovery Agent",
    description:
      "Flagship agent designed to search live scholarship sources, evaluate student eligibility, verify findings, and export spreadsheets.",
    icon: GraduationCap,
  },
] as const;

export default function HomePage() {
  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-border bg-card px-4 lg:px-6">
        <div className="flex items-center gap-2.5">
          <span
            aria-hidden="true"
            className="flex size-6 items-center justify-center rounded-md bg-primary text-xs font-semibold text-primary-foreground"
          >
            DA
          </span>
          <span className="text-[13px] font-medium text-foreground">
            {APP_IDENTITY.name}
          </span>
        </div>

        <div className="flex items-center gap-2.5">
          <Badge
            variant="outline"
            className="hidden h-7 rounded-full border-border bg-secondary px-2.5 font-mono text-xs text-muted-foreground sm:inline-flex"
          >
            {APP_IDENTITY.event} — {APP_IDENTITY.problemStatement}
          </Badge>
          <ThemeToggle />
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col justify-center gap-8 px-4 py-12 sm:px-6 lg:py-16">
        <section className="flex flex-col items-start gap-5 rounded-lg border border-border bg-card p-6 sm:p-8">
          <Badge
            variant="outline"
            className="h-6 gap-1.5 rounded-full border-border bg-secondary px-2.5 text-xs font-medium text-foreground"
          >
            <span className="size-1.5 rounded-full bg-indigo" aria-hidden="true" />
            <span>
              {APP_IDENTITY.event} · {APP_IDENTITY.problemStatement}
            </span>
          </Badge>

          <div className="flex flex-col gap-2">
            <h1 className="text-2xl font-semibold tracking-[-0.02em] text-foreground sm:text-3xl">
              {APP_IDENTITY.name}
            </h1>
            <p className="text-base font-medium text-primary-text sm:text-lg">
              {APP_IDENTITY.tagline}
            </p>
          </div>

          <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground">
            {APP_IDENTITY.summary}
          </p>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <Link href="/dashboard" className={buttonVariants({ size: "lg" })}>
              <span>Open Workspace</span>
              <ArrowRight data-icon="inline-end" strokeWidth={1.5} aria-hidden="true" />
            </Link>
            <Link
              href="/templates"
              className={buttonVariants({ variant: "outline", size: "lg" })}
            >
              <span>Explore Templates</span>
            </Link>
          </div>
        </section>

        <section
          aria-label="Core product pillars"
          className="grid divide-y divide-border overflow-hidden rounded-lg border border-border bg-card sm:grid-cols-3 sm:divide-x sm:divide-y-0"
        >
          {PILLARS.map((pillar) => {
            const Icon = pillar.icon;
            return (
              <div key={pillar.title} className="flex flex-col gap-2.5 p-5">
                <div className="flex items-center gap-2 text-foreground">
                  <Icon
                    className="size-4 shrink-0 text-primary-text"
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                  <h2 className="text-[15px] font-semibold leading-[22px] tracking-[-0.01em] text-foreground">
                    {pillar.title}
                  </h2>
                </div>
                <p className="text-[13px] leading-[18px] text-muted-foreground">
                  {pillar.description}
                </p>
              </div>
            );
          })}
        </section>

        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4 text-xs text-muted-foreground">
          <span>
            {APP_IDENTITY.event} · Next.js App Router, TypeScript, Tailwind CSS,
            and shadcn/ui.
          </span>
          <span className="font-mono">Shared Dynamic AI Harness</span>
        </footer>
      </main>
    </div>
  );
}
