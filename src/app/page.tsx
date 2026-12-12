import Link from "next/link";
import { ArrowRight, Bot, GraduationCap, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { APP_IDENTITY } from "@/lib/app-config";

const PILLARS = [
  {
    title: "Dynamic AI Agent Studio",
    description:
      "No-code workspace to define, customize, persist, and launch specialized task-completion agents.",
    icon: Bot,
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
    <main className="relative flex flex-1 flex-col items-center justify-center px-6 py-16 sm:px-10">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-80 bg-[radial-gradient(ellipse_at_top,oklch(0.62_0.21_268_/_0.14),transparent_70%)]"
      />

      <div className="relative flex w-full max-w-4xl flex-col gap-12">
        <header className="flex flex-col items-start gap-5">
          <Badge
            variant="outline"
            className="border-primary/50 bg-primary/15 text-primary-text"
          >
            {APP_IDENTITY.event} · {APP_IDENTITY.problemStatement}
          </Badge>

          <div className="flex flex-col gap-3">
            <h1 className="text-3xl font-semibold tracking-tight text-foreground sm:text-5xl">
              {APP_IDENTITY.name}
            </h1>
            <p className="text-lg font-medium text-primary-text sm:text-xl">
              {APP_IDENTITY.tagline}
            </p>
          </div>

          <p className="max-w-xl text-pretty text-base leading-relaxed text-muted-foreground">
            {APP_IDENTITY.summary}
          </p>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <Link href="/dashboard" className={buttonVariants({ size: "lg" })}>
              <span>Open Workspace</span>
              <ArrowRight data-icon="inline-end" aria-hidden="true" />
            </Link>
            <Link
              href="/templates"
              className={buttonVariants({ variant: "outline", size: "lg" })}
            >
              <span>Explore Templates</span>
            </Link>
          </div>
        </header>

        <section
          aria-label="Core product pillars"
          className="grid gap-4 sm:grid-cols-3"
        >
          {PILLARS.map((pillar) => {
            const Icon = pillar.icon;
            return (
              <Card
                key={pillar.title}
                className="border border-border/80 bg-card/85 ring-0"
              >
                <CardHeader className="gap-3">
                  <div className="flex size-9 items-center justify-center rounded-lg border border-primary/40 bg-primary/15 text-primary-text">
                    <Icon className="size-4" aria-hidden="true" />
                  </div>
                  <CardTitle className="text-base font-medium text-foreground">
                    {pillar.title}
                  </CardTitle>
                  <CardDescription className="leading-relaxed text-muted-foreground">
                    {pillar.description}
                  </CardDescription>
                </CardHeader>
              </Card>
            );
          })}
        </section>

        <footer className="border-t border-border pt-6 text-xs text-muted-foreground">
          Edvinci AI Hackathon 2026 · Built with Next.js App Router, TypeScript,
          Tailwind CSS, and shadcn/ui.
        </footer>
      </div>
    </main>
  );
}
