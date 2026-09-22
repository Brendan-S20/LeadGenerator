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

beforeEach(() => {
  fixture = makeOpsFixture();
});

afterEach(() => {
  fixture.cleanup();
});

function seed(f: OpsFixture): void {
  writeProspect(f.roots, "a-ready");
  writeSite(f.roots, "a-ready");
  writeProspect(f.roots, "b-ready");
  writeSite(f.roots, "b-ready");
  writeProspect(f.roots, "c-failed");
  writeSiteFailure(f.roots, "c-failed");
  writeProspect(f.roots, "d-generating");
  writePartialSite(f.roots, "d-generating");
  writeProspect(f.roots, "e-none");

  writeSubscription(f.roots, {
    slug: "a-ready",
    state: "active",
    tier: "growth",
    activeSessionId: "cs_test_fake_1",
  });
  writeSubscription(f.roots, { slug: "b-ready", state: "claimed" });
  writeSubscription(f.roots, { slug: "c-failed", state: "canceled" });

  writeInterest(f.roots, { businessName: "One", email: "a@example.com", submittedAt: "2026-09-22T10:00:00.000Z" });
  writeInterest(f.roots, { businessName: "Two", email: "b@example.com", submittedAt: "2026-09-22T10:00:01.000Z" });

  writeOutboxMessage(
    f.roots,
    {
      to: "owner@testbed.example",
      template: "magic_link",
      data: { linkUrl: "https://app.example/x", expiresAt: new Date("2026-09-22T11:00:00.000Z") },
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
    seed(fixture);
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
    seed(fixture);
    const overview = await collectOverview(fixture.roots);
    expect(overview.prospects).toBe((await listProspects(fixture.roots)).length);
    expect(overview.subscriptions).toBe(listSubscriptions(fixture.roots).length);
    expect(overview.interestSubmissions).toBe(listInterest(fixture.roots).length);
    expect(overview.outboxMessages).toBe(listOutbox(fixture.roots).length);
  });
});
