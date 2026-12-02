import { describe, expect, it, vi } from "vitest";

/** Issue #69: the ops loader lists Command active and past_due slugs only. */

const subs = vi.hoisted(() => ({
  "a-command": { state: "active", tier: "command" },
  "b-foundation": { state: "active", tier: "foundation" },
  "c-growth": { state: "active", tier: "growth" },
  "d-command-late": { state: "past_due", tier: "command" },
  "e-command-canceled": { state: "canceled", tier: "command" },
}) as Record<string, { state: string; tier: string }>);
vi.mock("@/app/_lib/billing/store", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/billing/store")>()),
  listSubscriptionSlugs: async () => Object.keys(subs).sort(),
  loadSubscription: async (slug: string) => subs[slug],
}));

import { loadReplyDraftTenantSlugs } from "./reply-draft-tenants";

describe("loadReplyDraftTenantSlugs", () => {
  it("lists Command active and past_due tenants; Foundation, Growth and canceled are not listed", async () => {
    expect(await loadReplyDraftTenantSlugs()).toEqual(["a-command", "d-command-late"]);
  });
});
