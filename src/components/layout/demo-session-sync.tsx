"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";

/**
 * Ensures first-time visitors arriving when proxy session initialization was deferred
 * receive a valid signed HttpOnly demo session cookie and refresh workspace data.
 */
export function DemoSessionSync({
  hasSession,
}: {
  hasSession: boolean;
}) {
  const router = useRouter();
  const triggeredRef = useRef(false);

  useEffect(() => {
    if (hasSession || triggeredRef.current) return;
    triggeredRef.current = true;

    let cancelled = false;
    fetch("/api/session", {
      method: "GET",
      cache: "no-store",
      credentials: "same-origin",
    })
      .then((res) => {
        if (!cancelled && res.ok) {
          router.refresh();
        }
      })
      .catch(() => {
        // Silent recovery: page renders empty uninitialized state cleanly
      });

    return () => {
      cancelled = true;
    };
  }, [hasSession, router]);

  return null;
}
