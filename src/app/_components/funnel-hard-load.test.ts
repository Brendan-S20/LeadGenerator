import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Issue #506: on a hard load of /start, `FunnelMark`'s mount effect ran before
 * Vercel's `<Analytics />` had set up its queue (`window.va`), so `track()`
 * dropped `start_view`. These tests replay React's effect order with the
 * library's real `inject()` and check what lands in the script's queue.
 */

type Effect = { who: string; run: () => void };
const effects = vi.hoisted(() => ({ list: [] as { who: string; run: () => void }[], current: "" }));

vi.mock("react", async (importOriginal) => {
  const real = await importOriginal<typeof import("react")>();
  return {
    ...real,
    useEffect: (run: () => void) => {
      effects.list.push({ who: effects.current, run });
    },
  };
});

// Vercel's component, reduced to what it does on mount: the real `inject()`,
// which sets up the queue and registers `beforeSend` first.
vi.mock("@vercel/analytics/next", async () => {
  const { inject } = await import("@vercel/analytics");
  return {
    Analytics: (props: Record<string, unknown>) => {
      effects.list.push({ who: "Analytics", run: () => inject({ ...props, framework: "next" }) });
      return null;
    },
  };
});

function storage(): Storage {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, String(v)),
    removeItem: (k) => void m.delete(k),
    clear: () => m.clear(),
    key: (i) => [...m.keys()][i] ?? null,
    get length() {
      return m.size;
    },
  };
}

type Win = { va?: unknown; vaq?: unknown[][] };

async function hardLoad(href = "https://customerready.app/start") {
  vi.resetModules();
  effects.list = [];
  const sessionStorage = storage();
  vi.stubGlobal("window", { location: { href }, localStorage: storage(), sessionStorage });
  vi.stubGlobal("document", {
    referrer: "",
    head: { querySelector: () => null, appendChild: () => undefined },
    createElement: () => ({ dataset: {} }),
  });
  const mod = await import("./site-analytics");
  effects.current = "FunnelMark";
  renderToStaticMarkup(createElement(mod.FunnelMark, { event: "start_view", once: "start" }));
  effects.current = "SiteAnalytics";
  renderToStaticMarkup(createElement(mod.SiteAnalytics));
  const by = (who: string) => effects.list.filter((e: Effect) => e.who === who).map((e: Effect) => e.run);
  return { mod, funnelMark: by("FunnelMark"), inject: by("Analytics"), site: by("SiteAnalytics") };
}

const queue = () => ((globalThis as unknown as { window: Win }).window.vaq ?? []) as unknown[][];
const startViews = () => queue().filter((q) => q[0] === "event" && (q[1] as { name?: string }).name === "start_view");

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("issue #506: a hard load of /start queues one start_view", () => {
  it("queues start_view after beforeSend when the page's effect runs first (React's order)", async () => {
    const { mod, funnelMark, inject, site } = await hardLoad();
    for (const run of [...funnelMark, ...inject, ...site]) run();

    const q = queue();
    expect(q[0]).toEqual(["beforeSend", mod.beforeSend]);
    expect(startViews()).toHaveLength(1);
    expect(q.findIndex((e) => e[0] === "event")).toBeGreaterThan(0);
    expect(startViews()[0]?.[1]).toMatchObject({ name: "start_view", data: { campaign: "(none)", source: "(direct)" } });
  });

  it("still sends it, after beforeSend, when Vercel's Suspense-wrapped component mounts later", async () => {
    const { mod, funnelMark, inject, site } = await hardLoad();
    for (const run of [...funnelMark, ...site]) run();
    expect(queue()).toHaveLength(0);

    for (const run of inject) run();
    vi.advanceTimersByTime(100);
    expect(queue()[0]).toEqual(["beforeSend", mod.beforeSend]);
    expect(startViews()).toHaveLength(1);
  });

  it("honours once: running the mark again in the same tab queues nothing more", async () => {
    const { funnelMark, inject, site } = await hardLoad();
    for (const run of [...funnelMark, ...inject, ...site]) run();
    for (const run of funnelMark) run();
    vi.advanceTimersByTime(10_000);
    expect(startViews()).toHaveLength(1);
  });

  it("sends nothing from an internal browser, and gives up quietly if analytics never loads", async () => {
    const internal = await hardLoad("https://customerready.app/start?internal=1");
    for (const run of [...internal.funnelMark, ...internal.inject, ...internal.site]) run();
    expect(startViews()).toHaveLength(0);

    const never = await hardLoad();
    for (const run of [...never.funnelMark, ...never.site]) run();
    vi.advanceTimersByTime(10_000);
    expect((globalThis as unknown as { window: Win }).window.va).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });
});
