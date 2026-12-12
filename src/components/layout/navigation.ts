import type { LucideIcon } from "lucide-react";
import { Bot, LayoutDashboard, LayoutGrid } from "lucide-react";

export interface NavItem {
  label: string;
  href: string;
  icon: LucideIcon;
  description: string;
}

export interface NavGroup {
  group: string;
  items: readonly NavItem[];
}

export const APP_NAVIGATION_GROUPS: readonly NavGroup[] = [
  {
    group: "Overview",
    items: [
      {
        label: "Dashboard",
        href: "/dashboard",
        icon: LayoutDashboard,
        description: "Workspace summary, agents, and recent runs",
      },
    ],
  },
  {
    group: "Build",
    items: [
      {
        label: "My Agents",
        href: "/agents",
        icon: Bot,
        description: "Configured agents in your workspace",
      },
      {
        label: "Templates",
        href: "/templates",
        icon: LayoutGrid,
        description: "Reusable verified agent templates",
      },
    ],
  },
];

export const ROUTE_TITLES: Record<string, { title: string; subtitle: string }> = {
  "/dashboard": {
    title: "Dashboard",
    subtitle: "Workspace overview",
  },
  "/agents": {
    title: "My Agents",
    subtitle: "Configured agents in this workspace",
  },
  "/templates/scholarship-discovery": {
    title: "Configure Scholarship Discovery Agent",
    subtitle: "Student profile & verified template instantiation",
  },
  "/templates": {
    title: "Templates",
    subtitle: "Verified agent blueprints",
  },
  "/studio/new": {
    title: "Create Agent",
    subtitle: "Configure custom agent definition",
  },
  "/studio": {
    title: "Edit Agent",
    subtitle: "Agent Studio configuration",
  },
  "/workspace": {
    title: "Agent Workspace",
    subtitle: "Task execution & Dynamic Harness Inspector",
  },
};

export function resolveRouteMeta(pathname: string): {
  title: string;
  subtitle: string;
} {
  for (const [prefix, meta] of Object.entries(ROUTE_TITLES)) {
    if (pathname === prefix || pathname.startsWith(`${prefix}/`)) {
      return meta;
    }
  }
  return {
    title: "Workspace",
    subtitle: "Dynamic AI Agent Studio",
  };
}
