import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { setProviders } from "@/lib/providers";
import { fakeBillingProvider } from "@/lib/providers/billing";
import { fakeTransactionalEmailProvider } from "@/lib/providers/email";
import { emptySubscription, loadSubscription, overwriteSubscription, type StoreRoot } from "@/app/_lib/billing/store";
import { ensureTenant, TEST_BACKEND, useStoreBackend } from "@/app/_lib/testing/store-backend";
import { resetBillingBootstrapForTests } from "@/app/_lib/billing/bootstrap";
import { POST } from "./route";

let dir: string;
let root: StoreRoot;

// Either backend, per DATA_BACKEND for the run (ADR-0017). In postgres mode a
// subscription hangs off a tenants row, so the one slug these tests use gets
// one first; in files mode that is a no-op.
useStoreBackend();
beforeEach(async () => {
  await ensureTenant("acme-hvac");
});

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "northlight-webhook-route-"));
  root = { subscriptionsRoot: dir };
  process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR = dir;
  resetBillingBootstrapForTests();
  setProviders({
    models: null as never,
    places: null as never,
    gbp: null as never,
    domains: null as never,
    outbound: null as never,
    email: fakeTransactionalEmailProvider({ outbox: { dir: join(dir, "outbox") } }),
    billing: fakeBillingProvider(),
  });
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  delete process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR;
});

function post(body: unknown): NextRequest {
  return new NextRequest(new URL("http://customerready.app/api/billing/webhook"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const EVENT = {
  type: "checkout.completed",
  sessionId: "cs_test_route_1",
  tenantSlug: "acme-hvac",
  tier: "growth",
  occurredAt: "2026-09-21T12:00:00.000Z",
  test: true,
};

// The route serves only the files backend (the dev fake); route.postgres.test.ts
// proves the refusal with the postgres store pinned.
describe.runIf(TEST_BACKEND === "files")("POST /api/billing/webhook", () => {
  it("applies a valid TEST event and moves the subscription to active", async () => {
    await overwriteSubscription({ ...emptySubscription("acme-hvac"), state: "claimed" }, root);

    const res = await POST(post(EVENT));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toMatchObject({ ok: true, applied: true, state: "active" });
    expect((await loadSubscription("acme-hvac", root)).state).toBe("active");
  });

  it("is idempotent on the exact same body replayed", async () => {
    await overwriteSubscription({ ...emptySubscription("acme-hvac"), state: "claimed" }, root);

    const first = await POST(post(EVENT));
    expect((await first.json()).applied).toBe(true);

    const second = await POST(post(EVENT));
    const secondBody = await second.json();
    expect(secondBody.applied).toBe(false);
    expect(secondBody.state).toBe("active");

    expect((await loadSubscription("acme-hvac", root)).receipts).toHaveLength(1);
  });

  it("refuses a non-test event outright", async () => {
    const res = await POST(post({ ...EVENT, test: false }));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body).toEqual({ ok: false, error: "non_test_event_refused" });
  });

  it("refuses an event with an unknown tier", async () => {
    const res = await POST(post({ ...EVENT, tier: "platinum" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("invalid_event");
  });

  it("refuses invalid JSON", async () => {
    const req = new NextRequest(new URL("http://customerready.app/api/billing/webhook"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "not json",
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
  });

  it("refuses an illegal transition with a 500 rather than silently accepting it", async () => {
    // No subscription record at all: default state "none", and
    // checkout.completed cannot legally move "none" to "active".
    await expect(POST(post(EVENT))).rejects.toThrow();
  });

  it("refuses every request, unread and unwritten, when the backend at request time is not files", async () => {
    await overwriteSubscription({ ...emptySubscription("acme-hvac"), state: "claimed" }, root);
    const before = await loadSubscription("acme-hvac", root);
    const previous = { backend: process.env.DATA_BACKEND, vercel: process.env.VERCEL };
    try {
      for (const env of [{ DATA_BACKEND: "postgres" }, { DATA_BACKEND: "files", VERCEL: "1" }, { DATA_BACKEND: "sqlite" }]) {
        process.env.DATA_BACKEND = env.DATA_BACKEND;
        if ("VERCEL" in env) process.env.VERCEL = env.VERCEL;
        else delete process.env.VERCEL;
        const req = post(EVENT);
        const res = await POST(req);
        expect(res.status).toBe(404);
        expect(await res.text()).toBe("");
        expect(req.bodyUsed).toBe(false);
      }
    } finally {
      if (previous.backend === undefined) delete process.env.DATA_BACKEND;
      else process.env.DATA_BACKEND = previous.backend;
      if (previous.vercel === undefined) delete process.env.VERCEL;
      else process.env.VERCEL = previous.vercel;
    }
    expect(await loadSubscription("acme-hvac", root)).toEqual(before);
  });
});
