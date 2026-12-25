"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/**
 * Polls by refreshing the server-rendered page while a stamp/redemption
 * request is pending, so approve/reject/expire shows up without the
 * customer token ever reaching browser JS (no realtime subscription).
 */
export function RefreshPoller({ intervalMs = 4000 }: { intervalMs?: number }) {
  const router = useRouter();
  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, intervalMs);
    return () => clearInterval(id);
  }, [router, intervalMs]);
  return null;
}
