"use client";

import { usePathname } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { MobileNavigation } from "@/components/layout/mobile-navigation";
import { resolveRouteMeta } from "@/components/layout/navigation";
import { ThemeToggle } from "@/components/layout/theme-toggle";
import { GuardedLink } from "@/components/layout/unsaved-navigation-context";
import { Badge } from "@/components/ui/badge";
import { formatShortWorkspaceId } from "@/lib/dashboard/formatters";

export function AppHeader({ workspaceId }: { workspaceId: string | null }) {
  const pathname = usePathname();
  const routeMeta = resolveRouteMeta(pathname);

  return (
    <header className="sticky top-0 z-30 flex h-12 shrink-0 items-center justify-between gap-4 border-b border-border bg-card px-4 lg:px-6">
      <div className="flex min-w-0 items-center gap-3">
        <MobileNavigation workspaceId={workspaceId} />
        <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-2 text-[13px]">
          <GuardedLink
            href="/dashboard"
            className="hidden text-muted-foreground transition-colors duration-[var(--duration-state)] hover:text-foreground sm:inline"
          >
            Workspace
          </GuardedLink>
          <span
            aria-hidden="true"
            className="hidden text-muted-foreground sm:inline"
          >
            /
          </span>
          <span className="truncate font-medium text-foreground">
            {routeMeta.title}
          </span>
        </nav>
      </div>

      <div className="flex shrink-0 items-center gap-2.5">
        <Badge
          variant="outline"
          className="h-7 gap-1.5 rounded-full border-border bg-secondary px-2.5 text-xs font-medium text-foreground"
        >
          <ShieldCheck
            className="size-3.5 text-primary-text"
            strokeWidth={1.5}
            aria-hidden="true"
          />
          <span className="hidden sm:inline">Demo Workspace</span>
          <span className="font-mono text-muted-foreground tabular-nums">
            {formatShortWorkspaceId(workspaceId)}
          </span>
        </Badge>

        <ThemeToggle />
      </div>
    </header>
  );
}
