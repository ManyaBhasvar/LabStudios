"use client";

import { usePathname } from "next/navigation";
import { MobileNavigation } from "@/components/layout/mobile-navigation";
import { resolveRouteMeta } from "@/components/layout/navigation";
import { ThemeToggle } from "@/components/layout/theme-toggle";
import { GuardedLink } from "@/components/layout/unsaved-navigation-context";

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
        <ThemeToggle />
      </div>
    </header>
  );
}
