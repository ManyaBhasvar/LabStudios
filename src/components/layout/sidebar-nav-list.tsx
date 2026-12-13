"use client";

import { usePathname } from "next/navigation";
import { APP_NAVIGATION_GROUPS } from "@/components/layout/navigation";
import { GuardedLink } from "@/components/layout/unsaved-navigation-context";
import { cn } from "@/lib/utils";

export function SidebarNavList({
  onNavigate,
  collapsed = false,
}: {
  onNavigate?: () => void;
  collapsed?: boolean;
}) {
  const pathname = usePathname();

  return (
    <nav
      aria-label="Workspace navigation"
      className={cn(
        "flex flex-1 flex-col gap-4 py-3",
        collapsed ? "px-1.5" : "px-2"
      )}
    >
      {APP_NAVIGATION_GROUPS.map((section) => (
        <div key={section.group} className="flex flex-col gap-1">
          <p
            className={cn(
              "px-2 py-1 text-xs font-medium text-muted-foreground",
              collapsed && "sr-only"
            )}
          >
            {section.group}
          </p>
          <ul className="flex flex-col gap-1">
            {section.items.map((item) => {
              const isActive =
                pathname === item.href || pathname.startsWith(`${item.href}/`);
              const Icon = item.icon;
              return (
                <li key={item.href}>
                  <GuardedLink
                    href={item.href}
                    onClick={onNavigate}
                    title={collapsed ? item.label : undefined}
                    aria-current={isActive ? "page" : undefined}
                    className={cn(
                      "relative flex min-h-10 items-center rounded-md text-[13px] font-medium transition-colors duration-[var(--duration-state)] ease-[var(--ease-state)] outline-none focus-visible:ring-2 focus-visible:ring-ring lg:min-h-8",
                      collapsed ? "justify-center px-2" : "gap-2 px-2",
                      isActive
                        ? "bg-sidebar-accent text-sidebar-accent-foreground"
                        : "text-muted-foreground hover:bg-secondary hover:text-foreground"
                    )}
                  >
                    {isActive ? (
                      <span
                        aria-hidden="true"
                        className="absolute left-0 top-1.5 bottom-1.5 w-0.5 rounded-full bg-indigo"
                      />
                    ) : null}
                    <Icon
                      strokeWidth={1.5}
                      className={cn(
                        "size-4 shrink-0",
                        isActive ? "text-indigo" : "text-muted-foreground"
                      )}
                      aria-hidden="true"
                    />
                    <span className={cn("truncate", collapsed && "sr-only")}>
                      {item.label}
                    </span>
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
