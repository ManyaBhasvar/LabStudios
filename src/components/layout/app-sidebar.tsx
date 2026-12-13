import { ShieldCheck, Terminal } from "lucide-react";
import { SidebarNavList } from "@/components/layout/sidebar-nav-list";
import { GuardedLink } from "@/components/layout/unsaved-navigation-context";
import { Separator } from "@/components/ui/separator";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { formatShortWorkspaceId } from "@/lib/dashboard/formatters";

export function AppSidebar({ workspaceId }: { workspaceId: string | null }) {
  return (
    <aside
      aria-label="Primary sidebar"
      className="hidden lg:flex lg:w-60 lg:shrink-0 lg:flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground"
    >
      <div className="flex h-14 items-center border-b border-sidebar-border px-4">
        <GuardedLink
          href="/"
          className="flex items-center gap-2 rounded-md text-sm font-semibold tracking-tight text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Terminal className="size-4 shrink-0 text-primary-text" aria-hidden="true" />
          <span className="truncate">Agent Studio</span>
        </GuardedLink>
      </div>

      <SidebarNavList />

      <div className="p-3">
        <Separator className="mb-3" />
        <Tooltip>
          <TooltipTrigger
            render={
              <div
                tabIndex={0}
                className="flex cursor-default flex-col gap-1 rounded-md border border-border bg-background/50 p-2.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            }
          >
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-medium text-foreground">
                <ShieldCheck
                  className="size-3.5 text-primary-text"
                  aria-hidden="true"
                />
                <span>Demo Workspace</span>
              </span>
              <span className="font-mono text-muted-foreground tabular-nums">
                {formatShortWorkspaceId(workspaceId)}
              </span>
            </div>
            <p className="text-muted-foreground">
              Isolated signed browser session
            </p>
          </TooltipTrigger>
          <TooltipContent side="right">
            Isolated anonymous workspace scoped by HttpOnly signed cookie.
          </TooltipContent>
        </Tooltip>
      </div>
    </aside>
  );
}
