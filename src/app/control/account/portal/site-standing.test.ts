import { describe, expect, it } from "vitest";
import type { PublishStore } from "@/app/_lib/publish/store";
import { ownerSiteOf } from "./site-standing";

/**
 * Issue #520 follow-up: /account never says "Your site is public" for a site
 * the public host is not serving (a fact change saved over a version stored
 * without `builtFacts`).
 */
const liveStore = {
  state: async () => ({ status: "live", publishedAt: "2026-12-01T12:00:00.000Z" }),
  latestEvent: async (_slug: string, action?: string) => (action === "publish" ? { result: "published" } : null),
} as unknown as PublishStore;
const plan = { state: "active" as const, live: true };
const view = { kind: "live" as const, publishedAt: "2026-12-01T12:00:00.000Z" };

describe("ownerSiteOf and what the host serves", () => {
  it("is paid_live while the host serves the published version", async () => {
    expect(await ownerSiteOf("alpha", plan, view, liveStore)).toBe("paid_live");
    expect(await ownerSiteOf("alpha", plan, view, liveStore, true)).toBe("paid_live");
  });

  it("is offline, never paid_live, when the host cannot serve it", async () => {
    expect(await ownerSiteOf("alpha", plan, view, liveStore, false)).toBe("offline");
  });
});
