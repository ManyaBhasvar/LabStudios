import { AppHeader } from "@/components/layout/app-header";
import { AppSidebar } from "@/components/layout/app-sidebar";
import { DemoSessionSync } from "@/components/layout/demo-session-sync";
import { UnsavedNavigationProvider } from "@/components/layout/unsaved-navigation-context";

export function AppShell({
  workspaceId,
  sessionInitialized,
  children,
}: {
  workspaceId: string | null;
  sessionInitialized: boolean;
  children: React.ReactNode;
}) {
  return (
    <UnsavedNavigationProvider>
      <div className="flex min-h-screen w-full bg-background text-foreground">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:bg-primary focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-primary-foreground focus:outline-none"
        >
          Skip to main content
        </a>

        <DemoSessionSync hasSession={sessionInitialized} />
        <AppSidebar workspaceId={workspaceId} />

        <div className="flex min-w-0 flex-1 flex-col">
          <AppHeader workspaceId={workspaceId} />
          <main id="main-content" tabIndex={-1} className="flex-1 outline-none">
            {children}
          </main>
        </div>
      </div>
    </UnsavedNavigationProvider>
  );
}
