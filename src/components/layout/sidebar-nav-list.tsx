"use client";

import { usePathname } from "next/navigation";
import { APP_NAVIGATION_GROUPS } from "@/components/layout/navigation";
import { GuardedLink } from "@/components/layout/unsaved-navigation-context";
import { cn } from "@/lib/utils";

export function SidebarNavList({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();

  return (
    <nav aria-label="Workspace navigation" className="flex flex-1 flex-col gap-5 px-3 py-4">
      {APP_NAVIGATION_GROUPS.map((section) => (
        <div key={section.group} className="flex flex-col gap-1">
          <p className="px-2.5 pb-1 text-xs font-medium text-muted-foreground">
            {section.group}
          </p>
          <ul className="flex flex-col gap-0.5">
            {section.items.map((item) => {
              const isActive =
                pathname === item.href || pathname.startsWith(`${item.href}/`);
              const Icon = item.icon;
              return (
                <li key={item.href}>
                  <GuardedLink
                    href={item.href}
                    onClick={onNavigate}
                    aria-current={isActive ? "page" : undefined}
                    className={cn(
                      "flex min-h-10 items-center gap-2.5 rounded-md px-2.5 py-2 text-sm transition-colors duration-150 outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      isActive
                        ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground"
                        : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                    )}
                  >
                    <Icon
                      className={cn(
                        "size-4 shrink-0",
                        isActive ? "text-primary-text" : "text-muted-foreground"
                      )}
                      aria-hidden="true"
                    />
                    <span className="truncate">{item.label}</span>
                  </GuardedLink>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}
