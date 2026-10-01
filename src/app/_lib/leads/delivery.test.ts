import { describe, expect, it } from "vitest";
import type { EmailMessage } from "@/lib/providers/email";
import type { TransactionalEmail } from "@/lib/providers/types";
import { LEAD_RECEIVED_APPROVED, LEAD_RECEIVED_LINES, LEAD_RECEIVED_REQUEST_LIST_LIVE } from "@/lib/providers/email";
import { inMemoryLeadStore, type LeadInsert } from "./store";
import {
  deliverLead,
  LEAD_NOTIFY_MAX_ATTEMPTS,
  LEAD_RETRY_EVERY_MINUTES,
  LEAD_RETRY_MIN_AGE_MS,
  runLeadRetry,
  type LeadDeliveryDeps,
} from "./delivery";

/**
 * LF3 delivery (compliance ll4, switch-on item 1): after a stored request,
 * `lead_received` goes to the tenant owner's ACCOUNT address only, read from
 * the account; a delivered request is stamped `notified_at`; a 15-minute cron
 * retries an undelivered one three times. Nothing goes to the requester.
 */

const SLUG = "vandenberg-roofing";
const OWNER = "owner@example.com";
const T0 = new Date("2026-10-01T12:00:00Z");

const lead = (patch: Partial<LeadInsert> = {}): LeadInsert => ({
  pack: "trades_replacement",
  formVersion: "a".repeat(64),
  name: "Ana Ruiz",
  phone: "(616) 555-0142",
  email: "ana@example.com",
  message: "Leak over the kitchen",
  extra: { town_or_zip: "49503" },
  receivedAt: T0,
  ...patch,
});

function harness(patch: Partial<LeadDeliveryDeps> = {}) {
  const store = inMemoryLeadStore();
  const sent: EmailMessage[] = [];
  const sender: TransactionalEmail = { kind: "transactional", send: async (m) => { sent.push(m); } };
  const deps: LeadDeliveryDeps = {
    store,
    ownerAddress: async () => OWNER,
    businessName: async () => "Vandenberg Roofing",
    sender: () => sender,
    accountUrl: () => "https://customerready.app/account",
    now: () => new Date(T0.getTime() + 60_000),
    log: () => undefined,
    ...patch,
  };
  return { store, sent, deps };
}

describe("the two lead_received constants flip in this commit (ll4 item 2)", () => {
  it("are true, and the pinned words carry the request-list line and the account link", () => {
    expect(LEAD_RECEIVED_APPROVED).toBe(true);
    expect(LEAD_RECEIVED_REQUEST_LIST_LIVE).toBe(true);
  });
});

describe("deliverLead", () => {
  it("sends lead_received to the owner's account address only, Reply-To the requester, and stamps notified_at", async () => {
    const h = harness();
    const id = await h.store.insertReturningId(SLUG, lead());
    expect(await deliverLead(SLUG, id, h.deps)).toBe("sent");
    expect(h.sent).toHaveLength(1);
    const m = h.sent[0] as Extract<EmailMessage, { template: "lead_received" }>;
    expect(m.template).toBe("lead_received");
    expect(m.to).toBe(OWNER);
    expect(m.replyTo).toBe("ana@example.com");
    expect(m.data.text).toContain(LEAD_RECEIVED_LINES.requestList);
    expect(m.data.text).toContain("https://customerready.app/account");
    const row = await h.store.getForDelivery(SLUG, id);
    expect(row?.notifiedAt).toBe(new Date(T0.getTime() + 60_000).toISOString());
    expect(row?.notifyAttempts).toBe(1);
    // Never twice.
    expect(await deliverLead(SLUG, id, h.deps)).toBe("already");
    expect(h.sent).toHaveLength(1);
  });

  it("the default owner address is the claimed account's own address, and nothing else", async () => {
    const { defaultOwnerAccountAddress } = await import("./delivery");
    const address = await defaultOwnerAccountAddress(SLUG, {
      subscription: async () => ({ accountId: "acct_1", ownerEmail: "claim-form@example.com" }),
      account: async (id) => (id === "acct_1" ? { email: OWNER } : null),
    });
    expect(address).toBe(OWNER);
    // No account attached: no address, never the claim form's ownerEmail.
    expect(
      await defaultOwnerAccountAddress(SLUG, { subscription: async () => ({ accountId: null, ownerEmail: "claim-form@example.com" }), account: async () => null }),
    ).toBeNull();
  });

  it("no owner account, no sender, or a failed send: an attempt is counted and notified_at stays empty", async () => {
    for (const [what, patch] of [
      ["no owner", { ownerAddress: async () => null }],
      ["no sender", { sender: () => null }],
      ["send throws", { sender: () => ({ kind: "transactional", send: async () => { throw new Error("smtp down"); } }) as TransactionalEmail }],
    ] as const) {
      const h = harness(patch as Partial<LeadDeliveryDeps>);
      const id = await h.store.insertReturningId(SLUG, lead());
      expect(await deliverLead(SLUG, id, h.deps), what).not.toBe("sent");
      const row = await h.store.getForDelivery(SLUG, id);
      expect(row?.notifiedAt, what).toBeNull();
      expect(row?.notifyAttempts, what).toBe(1);
    }
  });

  it("a sample is refused before anything is read or sent", async () => {
    const h = harness();
    const id = await h.store.insertReturningId("wendlecote-plumbing", lead());
    expect(await deliverLead("wendlecote-plumbing", id, h.deps)).toBe("refused");
    expect(h.sent).toEqual([]);
  });

  it("never sends from a store without the owner's request list: the email's list line would be false", async () => {
    const full = inMemoryLeadStore();
    const id = await full.insertReturningId(SLUG, lead());
    const { listForTenant: _l, deleteForTenant: _d, setNotRequest: _n, deleteForRequester: _r, ...noOwnerList } = full;
    const h = harness({ store: noOwnerList as unknown as LeadDeliveryDeps["store"] });
    expect(await deliverLead(SLUG, id, h.deps)).toBe("no_owner_list");
    expect(await runLeadRetry({ ...h.deps, tenants: async () => [SLUG] })).toEqual({ status: "no_store" });
    expect(h.sent).toEqual([]);
  });

  it("a request from another tenant is not found under this slug", async () => {
    const h = harness();
    const id = await h.store.insertReturningId("other-tenant", lead());
    expect(await deliverLead(SLUG, id, h.deps)).toBe("gone");
    expect(h.sent).toEqual([]);
  });
});

describe("runLeadRetry, the 15-minute cron", () => {
  it("the schedule: every 15 minutes, the first send plus three retries", () => {
    expect(LEAD_RETRY_EVERY_MINUTES).toBe(15);
    expect(LEAD_NOTIFY_MAX_ATTEMPTS).toBe(4);
  });

  it("retries an undelivered request three times and then leaves it for /ops", async () => {
    let fail = true;
    const h = harness({ sender: () => ({ kind: "transactional", send: async () => { if (fail) throw new Error("down"); } }) as TransactionalEmail });
    const id = await h.store.insertReturningId(SLUG, lead());
    expect(await deliverLead(SLUG, id, h.deps)).toBe("failed");
    const later = (min: number) => ({ ...h.deps, now: () => new Date(T0.getTime() + min * 60_000), tenants: async () => [SLUG] });
    expect(await runLeadRetry(later(15))).toMatchObject({ attempted: 1, sent: 0, failed: 1 });
    expect(await runLeadRetry(later(30))).toMatchObject({ attempted: 1, failed: 1 });
    expect(await runLeadRetry(later(45))).toMatchObject({ attempted: 1, failed: 1 });
    expect((await h.store.getForDelivery(SLUG, id))?.notifyAttempts).toBe(4);
    fail = false;
    // Four attempts in: no fifth, the row waits in /ops.
    expect(await runLeadRetry(later(60))).toMatchObject({ attempted: 0 });
    expect((await h.store.unnotifiedSummary()).count).toBe(1);
  });

  it("a retry that lands stamps notified_at; a fresh request is left to its own send", async () => {
    const h = harness();
    const stale = await h.store.insertReturningId(SLUG, lead({ receivedAt: T0 }));
    await h.store.insertReturningId(SLUG, lead({ receivedAt: new Date(T0.getTime() + 15 * 60_000 - LEAD_RETRY_MIN_AGE_MS + 1000) }));
    const out = await runLeadRetry({ ...h.deps, now: () => new Date(T0.getTime() + 15 * 60_000), tenants: async () => [SLUG] });
    expect(out).toMatchObject({ attempted: 1, sent: 1 });
    expect((await h.store.getForDelivery(SLUG, stale))?.notifiedAt).not.toBeNull();
  });

  it("no store with delivery methods: nothing to retry", async () => {
    const h = harness({ store: null });
    expect(await runLeadRetry({ ...h.deps, tenants: async () => [SLUG] })).toEqual({ status: "no_store" });
  });
});

describe("the /ops summary is counts and age only", () => {
  it("counts unnotified requests and gives the oldest one's receipt time, nothing a requester typed", async () => {
    const h = harness();
    await h.store.insertReturningId(SLUG, lead({ receivedAt: new Date("2026-10-01T09:00:00Z") }));
    await h.store.insertReturningId("other", lead({ receivedAt: new Date("2026-10-01T11:00:00Z") }));
    const summary = await h.store.unnotifiedSummary();
    expect(summary).toEqual({ count: 2, oldestReceivedAt: "2026-10-01T09:00:00.000Z" });
    expect(JSON.stringify(summary)).not.toMatch(/Ana|555|example|Leak/);
  });
});
