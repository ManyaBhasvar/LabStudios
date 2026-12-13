"use client";

import { useState } from "react";
import { Menu, ShieldCheck } from "lucide-react";
import { SidebarNavList } from "@/components/layout/sidebar-nav-list";
import { GuardedLink } from "@/components/layout/unsaved-navigation-context";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { formatShortWorkspaceId } from "@/lib/dashboard/formatters";

export function MobileNavigation({ workspaceId }: { workspaceId: string | null }) {
  const [open, setOpen] = useState(false);

  return (
    <div className="lg:hidden">
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger
          render={
            <Button
              variant="outline"
              size="icon-lg"
              aria-label="Open navigation menu"
              className="size-10"
            />
          }
        >
          <Menu aria-hidden="true" />
        </SheetTrigger>
        <SheetContent
          side="left"
          className="w-72 border-r border-sidebar-border bg-sidebar p-0 text-sidebar-foreground"
        >
          <SheetHeader className="border-b border-sidebar-border px-4 py-3 text-left">
            <SheetTitle className="flex items-center gap-2 text-sm font-semibold">
              <span
                aria-hidden="true"
                className="flex size-6 shrink-0 items-center justify-center rounded-md bg-primary text-xs font-semibold text-primary-foreground"
              >
                DA
              </span>
              <span>Dynamic AI Agent Studio</span>
            </SheetTitle>
            <SheetDescription className="text-xs text-muted-foreground">
              Demo workspace navigation
            </SheetDescription>
          </SheetHeader>

          <div className="flex flex-1 flex-col justify-between overflow-y-auto">
            <SidebarNavList onNavigate={() => setOpen(false)} />

            <div className="p-3">
              <Separator className="mb-3" />
              <div className="flex flex-col gap-1.5 rounded-md border border-border bg-background/50 p-3 text-xs">
                <div className="flex items-center gap-1.5 font-medium text-foreground">
                  <ShieldCheck
                    className="size-3.5 text-primary-text"
                    aria-hidden="true"
                  />
                  <span>Demo Workspace</span>
                </div>
                <p className="font-mono text-muted-foreground tabular-nums">
                  ID: {formatShortWorkspaceId(workspaceId)}
                </p>
                <GuardedLink
                  href="/"
                  onClick={() => setOpen(false)}
                  className="pt-1 text-primary underline-offset-4 hover:underline"
                >
                  Product Overview
                </GuardedLink>
              </div>
            </div>
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
