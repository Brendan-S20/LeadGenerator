import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { collectOverview } from "./overview";
import { listInterest } from "./interest";
import { listOutbox } from "./outbox";
import { listProspects } from "./prospects";
import { listSubscriptions } from "./subscriptions";
import {
  makeOpsFixture,
  writeInterest,
  writeOutboxMessage,
  writePartialSite,
  writeProspect,
  writeSite,
  writeSiteFailure,
  writeSubscription,
  type OpsFixture,
} from "./testing";

let fixture: OpsFixture;

beforeEach(async () => {
  fixture = makeOpsFixture();
});

afterEach(() => {
  fixture.cleanup();
});

async function seed(f: OpsFixture): Promise<void> {
  await writeProspect(f.roots, "a-ready");
  await writeSite(f.roots, "a-ready");
  await writeProspect(f.roots, "b-ready");
  await writeSite(f.roots, "b-ready");
  await writeProspect(f.roots, "c-failed");
  await writeSiteFailure(f.roots, "c-failed");
  await writeProspect(f.roots, "d-generating");
  await writePartialSite(f.roots, "d-generating");
  await writeProspect(f.roots, "e-none");

  await writeSubscription(f.roots, {
    slug: "a-ready",
    state: "active",
    tier: "growth",
    activeSessionId: "cs_test_fake_1",
  });
  await writeSubscription(f.roots, { slug: "b-ready", state: "claimed" });
  await writeSubscription(f.roots, { slug: "c-failed", state: "canceled" });

  await writeInterest(f.roots, { businessName: "One", email: "a@example.com", submittedAt: "2026-09-22T10:00:00.000Z" });
  await writeInterest(f.roots, { businessName: "Two", email: "b@example.com", submittedAt: "2026-09-22T10:00:01.000Z" });

  writeOutboxMessage(
    f.roots,
    {
      to: "owner@testbed.example",
      replyTo: "support@customerready.example", template: "magic_link",
      data: { businessName: "Alpha", linkUrl: "https://app.example/x", expiresAt: new Date("2026-09-22T11:00:00.000Z"), subject: "Your CustomerReady sign-in link", text: `Sign in:\n\n${"https://app.example/x"}` },
    },
    "2026-09-22T10:00:00.000Z",
    "aaaaaaaa",
  );
}

describe("collectOverview", () => {
  it("counts zero of everything on an empty machine", async () => {
    expect(await collectOverview(fixture.roots)).toEqual({
      prospects: 0,
      generatedSites: 0,
      generationByState: { none: 0, generating: 0, ready: 0, failed: 0 },
      subscriptions: 0,
      subscriptionsByState: { none: 0, claimed: 0, active: 0, past_due: 0, canceled: 0 },
      subscriptionsMarkedTest: 0,
      interestSubmissions: 0,
      outboxMessages: 0,
    });
  });

  it("counts prospects, generated sites, subscriptions by state, interest and outbox", async () => {
    await seed(fixture);
    expect(await collectOverview(fixture.roots)).toEqual({
      prospects: 5,
      generatedSites: 2,
      generationByState: { none: 1, generating: 1, ready: 2, failed: 1 },
      subscriptions: 3,
      subscriptionsByState: { none: 0, claimed: 1, active: 1, past_due: 0, canceled: 1 },
      subscriptionsMarkedTest: 1,
      interestSubmissions: 2,
      outboxMessages: 1,
    });
  });

  it("agrees with the lists the detail pages render, which is the only reason to trust it", async () => {
    await seed(fixture);
    const overview = await collectOverview(fixture.roots);
    expect(overview.prospects).toBe((await listProspects(fixture.roots)).length);
    expect(overview.subscriptions).toBe((await listSubscriptions(fixture.roots)).length);
    expect(overview.interestSubmissions).toBe((await listInterest(fixture.roots)).length);
    expect(overview.outboxMessages).toBe(listOutbox(fixture.roots).length);
  });
});
