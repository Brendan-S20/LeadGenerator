import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { tierById } from "@/lib/providers/billing";
import { TEST_BACKEND } from "@/app/_lib/testing/store-backend";
import { countByState, listSubscriptions } from "./subscriptions";
import { makeOpsFixture, writeSubscription, type OpsFixture } from "./testing";

let fixture: OpsFixture;

beforeEach(async () => {
  fixture = makeOpsFixture();
});

afterEach(() => {
  fixture.cleanup();
});

describe("listSubscriptions", () => {
  it("is empty, not an error, before any subscription exists", async () => {
    expect(await listSubscriptions(fixture.roots)).toEqual([]);
  });

  it("reads state, tier, price and timestamps off the record", async () => {
    await writeSubscription(fixture.roots, {
      slug: "testbed-roofing",
      state: "active",
      ownerEmail: "owner@testbed.example",
      accountId: "acct_abc",
      claimedAt: "2026-09-21T18:46:23.717Z",
      tier: "growth",
      startedAt: "2026-09-21T18:46:24.983Z",
      currentPeriodEnd: "2026-10-21T00:00:00.000Z",
      publishedAt: "2026-09-21T18:46:24.983Z",
    });

    const [row] = await listSubscriptions(fixture.roots);
    expect(row?.slug).toBe("testbed-roofing");
    expect(row?.state).toBe("active");
    expect(row?.tier).toBe("growth");
    expect(row?.tierName).toBe("Growth");
    expect(row?.priceUsd).toBe(tierById("growth").priceUsd);
    expect(row?.ownerEmail).toBe("owner@testbed.example");
    expect(row?.currentPeriodEnd).toBe("2026-10-21T00:00:00.000Z");
  });

  it("marks TEST from the record, by receipt or by a test session id, and not otherwise", async () => {
    await writeSubscription(fixture.roots, {
      slug: "a-receipt",
      state: "active",
      tier: "growth",
      receipts: [
        {
          key: "checkout.completed:cs_test_1:2026-09-21T18:46:24.983Z",
          type: "checkout.completed",
          at: "2026-09-21T18:46:24.983Z",
          tier: "growth",
          priceUsd: tierById("growth").priceUsd,
          test: true,
        },
      ],
    });
    await writeSubscription(fixture.roots, {
      slug: "b-session",
      state: "active",
      tier: "growth",
      activeSessionId: "cs_test_fake_1ng78xirq",
    });
    await writeSubscription(fixture.roots, { slug: "c-plain", state: "claimed" });

    const bySlug = new Map((await listSubscriptions(fixture.roots)).map((r) => [r.slug, r]));
    expect(bySlug.get("a-receipt")?.test).toBe(true);
    expect(bySlug.get("b-session")?.test).toBe(true);
    expect(bySlug.get("c-plain")?.test).toBe(false);
  });

  it("ignores the checkout session directory beside the records", async () => {
    await writeSubscription(fixture.roots, { slug: "real-one", state: "claimed" });
    const checkoutDir = join(fixture.roots.subscriptionsRoot, "checkout");
    mkdirSync(checkoutDir, { recursive: true });
    writeFileSync(join(checkoutDir, "cs_test_fake_1.json"), "{}", "utf8");

    expect((await listSubscriptions(fixture.roots)).map((r) => r.slug)).toEqual(["real-one"]);
  });

  // Files only: the table's tier CHECK refuses a tier the ladder does not
  // have, so in postgres mode this record cannot exist to be listed.
  it.runIf(TEST_BACKEND === "files")("keeps listing when one record names a tier the ladder no longer has", async () => {
    // tierById throws on an unknown id, which is right at checkout and wrong
    // in a listing: one stale record must not blank the page.
    writeFileSync(
      join(mkdirp(fixture.roots.subscriptionsRoot), "legacy.json"),
      JSON.stringify({ slug: "legacy", state: "active", tier: "starter", receipts: [], processedEventKeys: [] }),
      "utf8",
    );
    const [row] = await listSubscriptions(fixture.roots);
    expect(row?.tierName).toBeNull();
    expect(row?.tier).toBe("starter");
  });
});

describe("countByState", () => {
  it("counts every state, including the ones with no records", async () => {
    // Three-character slugs at least: tenants.slug's CHECK in postgres mode.
    await writeSubscription(fixture.roots, { slug: "a-1", state: "active" });
    await writeSubscription(fixture.roots, { slug: "b-1", state: "active" });
    await writeSubscription(fixture.roots, { slug: "c-1", state: "canceled" });

    expect(countByState(await listSubscriptions(fixture.roots))).toEqual({
      none: 0,
      claimed: 0,
      active: 2,
      past_due: 0,
      canceled: 1,
    });
  });
});

function mkdirp(dir: string): string {
  mkdirSync(dir, { recursive: true });
  return dir;
}
