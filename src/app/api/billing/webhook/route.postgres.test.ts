import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { setProviders } from "@/lib/providers";
import { fakeBillingProvider } from "@/lib/providers/billing";
import { fakeDb, type FakeDb } from "@/lib/providers/db";
import { fakeTransactionalEmailProvider } from "@/lib/providers/email";
import { setStoreDbForTests } from "@/app/_lib/data-backend";
import { ensureTenant } from "@/app/_lib/testing/store-backend";
import { resetBillingBootstrapForTests } from "@/app/_lib/billing/bootstrap";
import { emptySubscription, loadSubscription, overwriteSubscription } from "@/app/_lib/billing/store";
import { POST } from "./route";

// The unsigned webhook route with the postgres store pinned (the production
// backend): every request is refused with a bare 404 before the body is read,
// and nothing is written. The signed Stripe route replaces this one.
const pinnedBackend = vi.hoisted(() => {
  const previous = process.env.DATA_BACKEND;
  process.env.DATA_BACKEND = "postgres";
  return previous;
});
afterAll(() => {
  if (pinnedBackend === undefined) delete process.env.DATA_BACKEND;
  else process.env.DATA_BACKEND = pinnedBackend;
  setStoreDbForTests(null);
});

let db: FakeDb;

beforeEach(async () => {
  db = fakeDb();
  setStoreDbForTests(db);
  await ensureTenant("acme-hvac", db);
  resetBillingBootstrapForTests();
  setProviders({
    models: null as never,
    places: null as never,
    gbp: null as never,
    domains: null as never,
    outbound: null as never,
    email: fakeTransactionalEmailProvider({ outbox: { dir: "/nonexistent-outbox-never-written" } }),
    billing: fakeBillingProvider(),
  });
});

function post(body: string): NextRequest {
  return new NextRequest(new URL("http://customerready.app/api/billing/webhook"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
  });
}

describe("POST /api/billing/webhook, postgres backend", () => {
  it("refuses a well-formed test event with a bare 404, reads no body and writes nothing", async () => {
    await overwriteSubscription({ ...emptySubscription("acme-hvac"), state: "claimed", ownerEmail: "o@acme.example" });
    const before = await loadSubscription("acme-hvac");
    const bodies = [
      JSON.stringify({ type: "checkout.completed", sessionId: "cs_test_1", tenantSlug: "acme-hvac", tier: "growth", occurredAt: "2026-09-21T12:00:00.000Z", test: true }),
      JSON.stringify({ type: "payment.failed", sessionId: "cs_test_1", tenantSlug: "acme-hvac", tier: "growth", occurredAt: "2026-09-22T12:00:00.000Z", test: true }),
      JSON.stringify({ type: "invoice.paid", sessionId: "cs_test_1", tenantSlug: "acme-hvac", invoiceId: "in_1", amountPaidCents: 1, currency: "usd", tier: "growth", billingReason: "subscription_cycle", occurredAt: "2026-09-22T12:00:00.000Z", test: true }),
      "not json",
    ];
    for (const body of bodies) {
      const req = post(body);
      const res = await POST(req);
      expect(res.status).toBe(404);
      expect(await res.text()).toBe("");
      expect(req.bodyUsed).toBe(false);
    }
    expect(await loadSubscription("acme-hvac")).toEqual(before);
    expect(await loadSubscription("acme-hvac")).toMatchObject({ state: "claimed", live: null, processedEventKeys: [], receipts: [] });
  });
});
