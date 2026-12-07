"use client";

/**
 * Vercel Web Analytics for the product's own pages, plus the two things the
 * funnel needs on top of it (docs/03-compliance.md is unchanged by this: no
 * cookie, no identifier, nothing about a person in any event):
 *
 * 1. Internal traffic is dropped before it is sent. A browser is marked
 *    internal in localStorage by visiting any page with `?internal=1`
 *    (`?internal=0` clears it), and automatically on any `/ops` page, so the
 *    operator's own browsing never counts. The mark is never sent anywhere.
 * 2. First-landing attribution (UTM source, medium, campaign, else the
 *    referring host) is kept in sessionStorage for the tab and attached to
 *    each funnel event, so each campaign reads separately without Vercel's
 *    UTM add-on.
 *
 * Production only: the script's own `mode` is `auto`, and a preview's events
 * land under the Preview environment, which the dashboard filters out.
 */

import { useEffect } from "react";
import { Analytics } from "@vercel/analytics/next";
import { track, type BeforeSendEvent } from "@vercel/analytics";
import { analyticsSafeUrl, carriesClaimToken, keptPartsCarryClaimToken, referrerIsSafe } from "@/app/_lib/analytics/safe-url";
import {
  ATTR_STORAGE_KEY,
  INTERNAL_STORAGE_KEY,
  NO_ATTRIBUTION,
  attributionFrom,
  type Attribution,
  type FunnelEvent,
} from "@/app/_lib/analytics/funnel";

function safe<T>(read: () => T, fallback: T): T {
  try {
    return read();
  } catch {
    return fallback;
  }
}

export function isInternalBrowser(): boolean {
  return safe(() => window.localStorage.getItem(INTERNAL_STORAGE_KEY) === "1", false);
}

export function readAttribution(): Attribution {
  return safe(() => {
    const raw = window.sessionStorage.getItem(ATTR_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Partial<Attribution>) : null;
    return parsed && typeof parsed.campaign === "string" && typeof parsed.source === "string"
      ? { campaign: parsed.campaign, source: parsed.source }
      : NO_ATTRIBUTION;
  }, NO_ATTRIBUTION);
}

/**
 * Sends one funnel event from the browser, unless the browser is internal.
 * Properties are the tab's attribution, or `props` in its place: Vercel Pro
 * takes two properties per event.
 */
export function trackFunnel(name: FunnelEvent, props?: Record<string, string>): void {
  // A child's effect runs before the layout's, so the landing is read here too.
  markOnLanding();
  if (isInternalBrowser()) return;
  // Issue #506: on a hard load this runs before `<Analytics />` has set up the
  // script's queue (`window.va`), and `track()` would drop the event. Hold it
  // until the queue and `beforeSend` exist, then send in order.
  pending.push([name, props ?? readAttribution()]);
  flushPendingFunnel();
}

/** Funnel events waiting for the analytics queue, oldest first. */
const pending: [FunnelEvent, Record<string, string>][] = [];
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let retries = 0;
const RETRY_MS = 100;
const MAX_RETRIES = 50;

function analyticsReady(): boolean {
  return safe(() => typeof (window as Window & { va?: unknown }).va === "function", false);
}

/**
 * Sends held funnel events once `<Analytics />` has set up the queue. Its
 * `inject()` registers `beforeSend` before anything else is queued, so these
 * pass through it. Vercel's component sits inside Suspense and may mount in a
 * later commit than ours, so until then this retries briefly (about 5 s) and
 * then gives up, sending nothing.
 */
export function flushPendingFunnel(): void {
  if (analyticsReady()) {
    for (const [name, data] of pending.splice(0)) safe(() => track(name, data), undefined);
    return;
  }
  if (!pending.length || retryTimer !== null || retries >= MAX_RETRIES) return;
  retries += 1;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    flushPendingFunnel();
  }, RETRY_MS);
}

function markOnLanding(): void {
  safe(() => {
    const url = new URL(window.location.href);
    const flag = url.searchParams.get("internal");
    if (flag === "1" || url.pathname === "/ops" || url.pathname.startsWith("/ops/")) window.localStorage.setItem(INTERNAL_STORAGE_KEY, "1");
    if (flag === "0") window.localStorage.removeItem(INTERNAL_STORAGE_KEY);
    if (!window.sessionStorage.getItem(ATTR_STORAGE_KEY)) {
      const attr = attributionFrom(url.search, document.referrer, url.hostname);
      window.sessionStorage.setItem(ATTR_STORAGE_KEY, JSON.stringify(attr));
    }
  }, undefined);
}

/**
 * Runs before every pageview and custom event (issue #504). An internal
 * browser sends nothing. Every other address goes out with its query reduced
 * to cleaned campaign tags. The whole send is dropped (returning `null` stops
 * the script before it builds the request, so its `dp` route/path field goes
 * nowhere either) when the address cannot be read, or when the cleaned
 * address or the event's data still holds a claim token: a damaged claim link
 * keeps its token in the path, and a campaign tag can carry one. It is also
 * dropped when the referrer the script attaches as `r` (outside this hook,
 * issue #510) has a query, a fragment or a claim token, or cannot be read.
 */
export function beforeSend(event: BeforeSendEvent): BeforeSendEvent | null {
  if (isInternalBrowser()) return null;
  const referrer = safe<string | null>(() => (typeof document === "undefined" ? "" : document.referrer), null);
  const ownHost = safe(() => (typeof window === "undefined" ? "" : window.location.host), "");
  if (referrer === null || !referrerIsSafe(referrer, ownHost)) return null;
  const url = analyticsSafeUrl(event.url);
  if (!url || keptPartsCarryClaimToken(event.url)) return null;
  const extra = event as BeforeSendEvent & { payload?: unknown };
  if (extra.payload !== undefined) {
    const data = safe<string | null>(() => JSON.stringify(extra.payload) ?? "", null);
    if (data === null || carriesClaimToken(data)) return null;
  }
  return { ...event, url };
}

export function SiteAnalytics() {
  useEffect(markOnLanding, []);
  useEffect(flushPendingFunnel, []);
  return <Analytics beforeSend={beforeSend} />;
}

/**
 * Fires one funnel event when it renders. With `once`, at most once per tab
 * for that key (a reload or back button does not count twice); the key stays
 * in sessionStorage and is never sent.
 */
export function FunnelMark({ event, once, props }: { event: FunnelEvent; once?: string; props?: Record<string, string> }) {
  useEffect(() => {
    const key = once ? `cr_fired:${event}:${once}` : null;
    if (key && safe(() => window.sessionStorage.getItem(key) === "1", false)) return;
    trackFunnel(event, props);
    if (key) safe(() => window.sessionStorage.setItem(key, "1"), undefined);
    // Fires on mount only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}
