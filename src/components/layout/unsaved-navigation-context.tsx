"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  type ComponentProps,
  type MouseEvent,
} from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";

interface NavigationGuard {
  isDirty: boolean;
  onRequestLeave: (targetHref: string) => void;
}

interface UnsavedNavigationContextValue {
  registerNavigationGuard: (guard: NavigationGuard) => () => void;
  interceptNavigation: (
    targetHref: string,
    event?: MouseEvent<HTMLAnchorElement>
  ) => boolean;
}

const UnsavedNavigationContext =
  createContext<UnsavedNavigationContextValue | null>(null);

export function UnsavedNavigationProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const guardRef = useRef<NavigationGuard | null>(null);

  const registerNavigationGuard = useCallback((guard: NavigationGuard) => {
    guardRef.current = guard;
    return () => {
      if (guardRef.current === guard) {
        guardRef.current = null;
      }
    };
  }, []);

  const interceptNavigation = useCallback(
    (targetHref: string, event?: MouseEvent<HTMLAnchorElement>): boolean => {
      const guard = guardRef.current;
      if (!guard?.isDirty) return true;
      // Allow browser default behavior for modified clicks (new tab/window)
      if (
        event &&
        (event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey ||
          event.button !== 0)
      ) {
        return true;
      }
      const targetPath = targetHref.split("?")[0]?.split("#")[0] || "/";
      if (targetPath === pathname) return true;

      event?.preventDefault();
      guard.onRequestLeave(targetHref);
      return false;
    },
    [pathname]
  );

  useEffect(() => {
    return () => {
      guardRef.current = null;
    };
  }, []);

  const contextValue = useMemo(
    () => ({ registerNavigationGuard, interceptNavigation }),
    [registerNavigationGuard, interceptNavigation]
  );

  return (
    <UnsavedNavigationContext.Provider value={contextValue}>
      {children}
    </UnsavedNavigationContext.Provider>
  );
}

export function useUnsavedNavigationGuard(guard: NavigationGuard) {
  const ctx = useContext(UnsavedNavigationContext);
  const onLeaveRef = useRef(guard.onRequestLeave);

  useEffect(() => {
    onLeaveRef.current = guard.onRequestLeave;
  }, [guard.onRequestLeave]);

  useEffect(() => {
    if (!ctx || !guard.isDirty) return;
    return ctx.registerNavigationGuard({
      isDirty: guard.isDirty,
      onRequestLeave: (href) => onLeaveRef.current(href),
    });
  }, [ctx, guard.isDirty]);
}

export function useOptionalNavigationInterceptor() {
  return useContext(UnsavedNavigationContext);
}

export function GuardedLink({
  href,
  onClick,
  ...rest
}: ComponentProps<typeof Link>) {
  const ctx = useOptionalNavigationInterceptor();
  const hrefStr = typeof href === "string" ? href : href.pathname ?? "/";

  return (
    <Link
      href={href}
      onClick={(event) => {
        if (ctx && !ctx.interceptNavigation(hrefStr, event)) {
          return;
        }
        onClick?.(event);
      }}
      {...rest}
    />
  );
}
