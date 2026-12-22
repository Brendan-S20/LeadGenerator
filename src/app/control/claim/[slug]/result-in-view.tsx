"use client";

import { useEffect } from "react";

/**
 * Issue #895: brings a server action's answer on screen. The redirect carries
 * a fragment, which covers a browser with no script, but Next drops it when it
 * follows an action redirect, so the page would stay at the top. `at` changes
 * on every server render, so a second identical answer scrolls again.
 */
export function ResultInView({ target, at }: { target: string; at: number }) {
  useEffect(() => {
    document.getElementById(target)?.scrollIntoView({ block: "start" });
  }, [target, at]);
  return null;
}
