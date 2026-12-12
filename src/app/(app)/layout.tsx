import { Suspense } from "react";
import { cookies } from "next/headers";
import { AppShell } from "@/components/layout/app-shell";
import { Skeleton } from "@/components/ui/skeleton";
import {
  DEMO_SESSION_COOKIE_NAME,
  verifySignedDemoSession,
} from "@/lib/session/demo-session";

async function AuthenticatedAppShell({
  children,
}: {
  children: React.ReactNode;
}) {
  let workspaceId: string | null = null;
  let sessionInitialized = false;

  try {
    const cookieStore = await cookies();
    const rawToken = cookieStore.get(DEMO_SESSION_COOKIE_NAME)?.value;
    const verification = await verifySignedDemoSession(rawToken);
    if (verification.valid) {
      workspaceId = verification.session.ownerId;
      sessionInitialized = true;
    }
  } catch {
    workspaceId = null;
    sessionInitialized = false;
  }

  return (
    <AppShell
      workspaceId={workspaceId}
      sessionInitialized={sessionInitialized}
    >
      {children}
    </AppShell>
  );
}

function WorkspaceShellSkeleton() {
  return (
    <div className="flex min-h-screen w-full bg-background text-foreground">
      <div className="hidden lg:flex lg:w-60 lg:shrink-0 lg:flex-col border-r border-sidebar-border bg-sidebar p-4 gap-4">
        <Skeleton className="h-7 w-32" />
        <div className="flex flex-col gap-2 pt-2">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
        </div>
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-14 items-center justify-between border-b border-border px-6">
          <Skeleton className="h-5 w-28" />
          <Skeleton className="h-7 w-36" />
        </div>
        <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-6 py-6">
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
      </div>
    </div>
  );
}

export default function WorkspaceLayout({ children }: LayoutProps<"/">) {
  return (
    <Suspense fallback={<WorkspaceShellSkeleton />}>
      <AuthenticatedAppShell>{children}</AuthenticatedAppShell>
    </Suspense>
  );
}
