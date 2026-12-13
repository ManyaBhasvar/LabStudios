"use client";

import { usePathname } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { MobileNavigation } from "@/components/layout/mobile-navigation";
import { resolveRouteMeta } from "@/components/layout/navigation";
import { GuardedLink } from "@/components/layout/unsaved-navigation-context";
import { Badge } from "@/components/ui/badge";
import { formatShortWorkspaceId } from "@/lib/dashboard/formatters";

export function AppHeader({ workspaceId }: { workspaceId: string | null }) {
  const pathname = usePathname();
  const routeMeta = resolveRouteMeta(pathname);

  return (
    <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border bg-background/90 px-4 backdrop-blur-sm sm:px-6">
      <div className="flex min-w-0 items-center gap-3">
        <MobileNavigation workspaceId={workspaceId} />
        <div className="flex min-w-0 items-center gap-2 text-sm">
          <GuardedLink
            href="/dashboard"
            className="hidden text-muted-foreground transition-colors hover:text-foreground sm:inline"
          >
            Workspace
          </GuardedLink>
          <span
            aria-hidden="true"
            className="hidden text-muted-foreground/60 sm:inline"
          >
            /
          </span>
          <span className="truncate font-medium text-foreground">
            {routeMeta.title}
          </span>
        </div>
      </div>

      <div className="flex items-center gap-2.5">
        <Badge
          variant="outline"
          className="h-7 gap-1.5 border-border bg-card px-2.5 text-xs font-normal text-muted-foreground"
        >
          <ShieldCheck className="size-3.5 text-primary-text" aria-hidden="true" />
          <span className="hidden sm:inline">Demo Workspace</span>
          <span className="font-mono text-foreground tabular-nums">
            {formatShortWorkspaceId(workspaceId)}
          </span>
        </Badge>
      </div>
    </header>
  );
}
