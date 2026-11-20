import { after } from "next/server";
import { track } from "@vercel/analytics/server";
import type { FunnelEvent } from "./funnel";

type Props = Record<string, string>;

/**
 * Sends one funnel event from the server, after the response, and never lets
 * analytics fail or slow a buyer's step. Production deployments only, so a
 * preview or local run never counts.
 */
export function trackFunnelServer(name: FunnelEvent, props: Props = {}, env: NodeJS.ProcessEnv = process.env): void {
  if (env.VERCEL_ENV !== "production") return;
  after(async () => {
    try {
      await track(name, props);
    } catch {
      // Analytics is best effort.
    }
  });
}

/**
 * Tenants that are ours (operator test accounts), listed by slug in
 * `ANALYTICS_INTERNAL_TENANTS` (comma separated). Their server-side events are
 * not sent. Browser events are excluded by the browser's own mark instead
 * (`src/app/_components/site-analytics.tsx`).
 */
export function internalTenant(slug: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const list = (env.ANALYTICS_INTERNAL_TENANTS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return list.includes(slug);
}
