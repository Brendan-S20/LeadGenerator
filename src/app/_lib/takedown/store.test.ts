import { afterEach, describe, expect, it } from "vitest";
import type { ThrottleRule } from "@/app/_lib/accounts/throttle";
import { installMemoryTakedownRequestsForTests, memoryTakedownRequests } from "./memory";
import { submitTakedown, TAKEDOWN_HONEYPOT, takedownThrottleRules, type TakedownSubmitDeps } from "./store";

/** Issue #98, item 5: the public removal request form's submit, against the files backend's store. */

const AT = new Date("2026-10-28T15:00:00.000Z");

function form(fields: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
}

const good = { name: "Pat Alpha", email: "pat@alpha.example", relationship: "owner", message: "Please take it down." };

function deps(patch: Partial<TakedownSubmitDeps> = {}): TakedownSubmitDeps & { rules: ThrottleRule[][] } {
  const rules: ThrottleRule[][] = [];
  return {
    rules,
    store: memoryTakedownRequests,
    throttle: async (r) => (rules.push([...r]), { ok: true }),
    client: "203.0.113.9",
    known: async (slug) => slug === "alpha-roofing",
    now: AT,
    ...patch,
  };
}

afterEach(() => installMemoryTakedownRequestsForTests(null));

describe("submitTakedown", () => {
  it("stores one open request for a held slug, throttled per client and per address", async () => {
    const d = deps();
    expect(await submitTakedown("alpha-roofing", form(good), d)).toEqual({ status: "sent", scope: "site" });
    expect(d.rules[0]).toEqual(takedownThrottleRules("203.0.113.9", "pat@alpha.example"));
    expect(await memoryTakedownRequests().listForOps()).toEqual([
      expect.objectContaining({ slug: "alpha-roofing", requesterName: "Pat Alpha", relationship: "owner", message: "Please take it down.", receivedAt: AT.toISOString(), resolvedAt: null }),
    ]);
  });

  it("says sent and stores nothing for an unknown slug, a malformed slug or a filled honeypot", async () => {
    expect(await submitTakedown("nobody-roofing", form(good), deps())).toEqual({ status: "sent", scope: "site" });
    expect(await submitTakedown("../etc", form(good), deps())).toEqual({ status: "sent", scope: "site" });
    expect(await submitTakedown("alpha-roofing", form({ ...good, [TAKEDOWN_HONEYPOT]: "http://spam" }), deps())).toEqual({ status: "sent", scope: "site" });
    expect(await memoryTakedownRequests().listForOps()).toEqual([]);
  });

  it("names each bad field and stores nothing", async () => {
    const typed = { name: "", email: "nope", relationship: "boss", message: "x".repeat(1001) };
    const out = await submitTakedown("alpha-roofing", form(typed), deps());
    // Issue #817: what was typed comes back with the answer, so the form keeps it.
    expect(out).toEqual({ status: "invalid", errors: ["name", "email", "relationship", "message"], values: { ...typed, scope: "site", target: "" } });
    expect(await memoryTakedownRequests().listForOps()).toEqual([]);
  });

  it("a spent throttle answers limited and stores nothing; a store that throws answers failed", async () => {
    const values = { ...good, scope: "site", target: "" };
    expect(await submitTakedown("alpha-roofing", form(good), deps({ throttle: async () => ({ ok: false, reason: "rate_limited" }) }))).toEqual({ status: "limited", values });
    const broken = deps({ store: () => ({ ...memoryTakedownRequests(), insert: async () => { throw new Error("down"); } }) });
    expect(await submitTakedown("alpha-roofing", form(good), broken)).toEqual({ status: "failed", values });
    expect(await memoryTakedownRequests().listForOps()).toEqual([]);
  });

  it("closing a slug's requests closes only its open ones, and the queue reads open first", async () => {
    const q = memoryTakedownRequests();
    await q.insert("alpha-roofing", { requesterName: "A", requesterEmail: "a@x.example", relationship: "owner", message: null, at: new Date("2026-10-28T10:00:00Z") });
    await q.insert("beta-roofing", { requesterName: "B", requesterEmail: "b@x.example", relationship: "other", message: null, at: new Date("2026-10-28T11:00:00Z") });
    expect(await q.resolveOpenForTenant("alpha-roofing", { resolution: "taken_offline", resolvedBy: "operator:op_1", at: AT })).toBe(1);
    expect(await q.resolveOpenForTenant("alpha-roofing", { resolution: "taken_offline", resolvedBy: "operator:op_1", at: AT })).toBe(0);
    expect((await q.listForOps()).map((r) => [r.slug, r.resolution])).toEqual([
      ["beta-roofing", null],
      ["alpha-roofing", "taken_offline"],
    ]);
  });
});
