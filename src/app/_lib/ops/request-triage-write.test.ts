import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { BusinessFacts } from "@/lib/schemas/site";
import type { StoredIntake } from "@/app/_lib/intake/store";
import type { ProspectRecord } from "@/app/_lib/sites/store";
import { opsCsrfToken } from "./csrf";
import { OPS_SESSION_COOKIE } from "./gate";
import { installOpsAccounts, inMemoryOpsAccounts, type OpsAuditEntry, type ResolvedOpsSession } from "./accounts-db";
import { applyIntakeWrite, type IntakeWriteDeps } from "./intake-write";
import type { IntakeProspectDeps } from "./intake-prospect";
import type { InterestRow } from "./interest";
import { recordingLedger } from "./customer-write";
import { DECLINE_REASONS, REQUEST_AUDIT_ACTIONS, triageByKey } from "./request-inbox";

/**
 * Issue #170: the Requests inbox's triage acts on `POST /ops/intake/act`.
 * Each writes one ops_audit row and nothing else; the inbox reads the state
 * back from those rows (ADR-0065). An Other business request (#240) can be
 * researched, linked and closed, and Create refuses it with nothing written.
 * Made-up TEST data only; nothing leaves the process.
 */

const COOKIE = "a-session-cookie-value";
const SECRET = "y".repeat(40);
const GATE: ResolvedOpsSession = {
  session: { id: "sess-1", operatorId: "op-1", createdAt: "2026-11-16T00:00:00.000Z", expiresAt: "2026-11-17T00:00:00.000Z", revokedAt: null },
  operator: { id: "op-1", displayName: "Test Operator", secretScrypt: "x", createdAt: "2026-11-16T00:00:00.000Z", disabledAt: null },
};

const TRADE: StoredIntake = {
  id: "11111111-0000-4000-8000-000000000001",
  error: null,
  submittedAt: "2026-11-16T14:00:00.000Z",
  businessName: "Test Harbor Plumbing",
  trade: "plumbing",
  website: null,
  ownerName: "Test Owner",
  email: "owner@harbor.test",
  phone: "6165550100",
  acceptsTexts: false,
  city: "Holland",
  state: "MI",
  towns: [],
  services: ["Drain cleaning"],
  hours: "8 to 5",
  emergency: "no",
  license: null,
  notes: null,
  consentEmail: true,
} as StoredIntake;

const OTHER: StoredIntake = {
  ...TRADE,
  id: "11111111-0000-4000-8000-000000000002",
  businessName: "Test Paws Grooming",
  trade: "other: Dog grooming and nail trims" as StoredIntake["trade"],
  phone: "6165550101",
} as StoredIntake;

const INTEREST: InterestRow = { file: "2026-11-15-test.json", businessName: "Test Lakeside Bakery", email: "bake@lakeside.test", submittedAt: "2026-11-15T10:00:00.000Z", error: null };

const BUSINESS: ProspectRecord = {
  slug: "test-harbor-plumbing",
  facts: BusinessFacts.parse({ tenantId: "00000000-0000-4000-8000-000000000001", legalName: "Test Harbor Plumbing", displayName: "Test Harbor Plumbing", phone: "(616) 555-0100", city: "Holland" }),
};

let store: Map<string, ProspectRecord>;
let audit: OpsAuditEntry[];

function prospectDeps(): IntakeProspectDeps {
  return {
    reader: { listForOps: async () => [TRADE, OTHER] },
    load: async (slug) => store.get(slug) ?? null,
    save: async (record) => void store.set(record.slug, record),
    vertical: async () => null,
    setVertical: async () => undefined,
    newId: () => "00000000-0000-4000-8000-000000000042",
  };
}

function deps(): IntakeWriteDeps {
  return {
    prospect: prospectDeps(),
    link: { prospectExists: async (slug) => store.has(slug), link: async () => "https://x.test" },
    sender: () => null,
    replyTo: () => null,
    approved: false,
    cookie: () => COOKIE,
    interest: async () => [INTEREST],
  };
}

function req(fields: Record<string, string>): NextRequest {
  const csrf = opsCsrfToken(COOKIE, { OPS_SESSION_SIGNING_SECRET: SECRET }) as string;
  return new NextRequest("http://localhost/control/ops/intake/act", {
    method: "POST",
    headers: { host: "localhost:3000", origin: "http://localhost:3000", "content-type": "application/x-www-form-urlencoded", cookie: `${OPS_SESSION_COOKIE}=${COOKIE}` },
    body: new URLSearchParams({ ...fields, csrf }).toString(),
  });
}

const location = (res: Response) => res.headers.get("location") ?? "";

beforeEach(() => {
  process.env.OPS_SESSION_SIGNING_SECRET = SECRET;
  store = new Map([[BUSINESS.slug, BUSINESS]]);
  audit = [];
  installOpsAccounts({ ...inMemoryOpsAccounts(), appendAudit: async (e) => void audit.push(e) });
});

afterEach(() => {
  delete process.env.OPS_SESSION_SIGNING_SECRET;
  installOpsAccounts(null);
});

describe("triage acts on /ops/intake/act (issue #170)", () => {
  it("Research writes one row naming the request and the operator, and nothing else", async () => {
    const res = await applyIntakeWrite(req({ action: "request_research", request: `start:${TRADE.id}` }), GATE, deps());
    expect(res.status).toBe(303);
    expect(location(res)).toBe(`http://localhost:3000/ops/requests?triage=research&filter=all#req-start-${TRADE.id}`);
    expect(audit).toEqual([{ operatorId: "op-1", action: "request.research", target: `start:${TRADE.id}`, detail: { by: "Test Operator" } }]);
    expect(store.size).toBe(1);
  });

  it("Link names a business we hold; a slug with no record is refused with nothing written", async () => {
    const ok = await applyIntakeWrite(req({ action: "request_link", request: `start:${TRADE.id}`, slug: BUSINESS.slug }), GATE, deps());
    expect(location(ok)).toContain("triage=link");
    expect(audit).toEqual([{ operatorId: "op-1", action: "request.link", target: `start:${TRADE.id}`, detail: { by: "Test Operator", slug: BUSINESS.slug } }]);
    const missing = await applyIntakeWrite(req({ action: "request_link", request: `start:${TRADE.id}`, slug: "nobody-here" }), GATE, deps());
    expect(location(missing)).toContain("triage=no_business");
    expect(audit).toHaveLength(1);
  });

  it("Close takes only a fixed reason; free text is refused and never reaches the ledger", async () => {
    const bad = await applyIntakeWrite(req({ action: "request_close", request: `interest:${INTEREST.file}`, reason: "call me at 555" }), GATE, deps());
    expect(location(bad)).toContain("triage=no_reason");
    expect(audit).toEqual([]);
    const ok = await applyIntakeWrite(req({ action: "request_close", request: `interest:${INTEREST.file}`, reason: "spam_or_test" }), GATE, deps());
    expect(location(ok)).toContain("triage=close");
    expect(audit[0]).toMatchObject({ action: "request.close", target: `interest:${INTEREST.file}`, detail: { by: "Test Operator", reason: "spam_or_test" } });
  });

  it("refuses a request that is not in its list, and a malformed key, writing nothing", async () => {
    expect(location(await applyIntakeWrite(req({ action: "request_research", request: "start:not-there" }), GATE, deps()))).toContain("triage=no_request");
    expect((await applyIntakeWrite(req({ action: "request_research", request: "lead:x" }), GATE, deps())).status).toBe(400);
    expect((await applyIntakeWrite(req({ action: "request_research", request: "start:../x" }), GATE, deps())).status).toBe(400);
    expect(audit).toEqual([]);
  });

  it("an Other business request: researched, linked and closed like any request, but Create refuses it with no_pack and writes nothing", async () => {
    const created = await applyIntakeWrite(req({ action: "create_prospect", request: OTHER.id }), GATE, deps());
    expect(location(created)).toBe("http://localhost:3000/ops/requests?create=no_pack");
    expect(store.size).toBe(1);
    expect(audit).toEqual([]);
    await applyIntakeWrite(req({ action: "request_research", request: `start:${OTHER.id}` }), GATE, deps());
    // Issue #242: Close reads the ledger on an Other request, so this one is readable (and empty).
    await applyIntakeWrite(req({ action: "request_close", request: `start:${OTHER.id}`, reason: "not_a_fit" }), GATE, { ...deps(), ledger: () => ({ list: async () => [] }) });
    expect(audit.map((a) => a.action)).toEqual(["request.research", "request.close"]);
    expect(JSON.stringify(audit)).not.toContain("grooming");
  });

  it("a row that does not land is reported as not recorded, never as done", async () => {
    installOpsAccounts({
      ...inMemoryOpsAccounts(),
      appendAudit: async () => {
        throw new Error("down");
      },
    });
    const res = await applyIntakeWrite(req({ action: "request_research", request: `start:${TRADE.id}` }), GATE, deps());
    expect(location(res)).toContain("triage=not_recorded");
  });

  it("what the acts write is what the inbox reads back: research, link, close, reopen", async () => {
    const { accounts, ledger } = recordingLedger(inMemoryOpsAccounts(), (() => {
      let t = Date.parse("2026-11-16T15:00:00.000Z");
      return () => new Date((t += 60_000));
    })());
    installOpsAccounts(accounts);
    const key = `start:${TRADE.id}`;
    await applyIntakeWrite(req({ action: "request_research", request: key }), GATE, deps());
    await applyIntakeWrite(req({ action: "request_close", request: key, reason: "duplicate" }), GATE, deps());
    expect(triageByKey(await ledger.list({ actions: ["request.research", "request.close"], since: new Date(0) })).get(key)).toMatchObject({
      status: "closed",
      assignee: "Test Operator",
      closeReason: "duplicate",
    });
    await applyIntakeWrite(req({ action: "request_reopen", request: key }), GATE, deps());
    await applyIntakeWrite(req({ action: "request_link", request: key, slug: BUSINESS.slug }), GATE, deps());
    const state = triageByKey(await ledger.list({ actions: ["request.research", "request.close", "request.reopen", "request.link"], since: new Date(0) })).get(key);
    expect(state).toMatchObject({ status: "linked", slug: BUSINESS.slug, assignee: "Test Operator" });
    expect(state?.events.map((e) => e.action)).toEqual(["research", "close", "reopen", "link"]);
  });
});

describe("Accept and Decline on an Other business request (issue #242)", () => {
  const key = `start:${OTHER.id}`;
  let sends: number;

  function recording() {
    let t = Date.parse("2026-11-16T15:00:00.000Z");
    const rec = recordingLedger(inMemoryOpsAccounts(), () => new Date((t += 60_000)));
    installOpsAccounts(rec.accounts);
    const d: IntakeWriteDeps = {
      ...deps(),
      ledger: () => rec.ledger,
      approved: true,
      replyTo: () => "support@example.test",
      sender: () => ({ send: async () => void sends++ }) as unknown as ReturnType<IntakeWriteDeps["sender"]>,
    };
    const act = async (action: string, fields: Record<string, string> = {}, over: Partial<IntakeWriteDeps> = {}) =>
      location(await applyIntakeWrite(req({ action, request: key, ...fields }), GATE, { ...d, ...over }));
    const state = async () => triageByKey(await rec.ledger.list({ actions: REQUEST_AUDIT_ACTIONS, since: new Date(0) })).get(key);
    return { ...rec, act, state };
  }

  beforeEach(() => {
    sends = 0;
  });

  it("Accept stores one row and reads back as ready to build; nothing is built or sent", async () => {
    const r = recording();
    expect(await r.act("request_accept")).toBe(`http://localhost:3000/ops/requests?triage=accept&filter=all#req-start-${OTHER.id}`);
    expect(r.rows).toEqual([{ action: "request.accept", target: key, detail: { by: "Test Operator" }, at: expect.any(String) }]);
    expect(await r.state()).toMatchObject({ status: "accepted", assignee: "Test Operator" });
    expect(store.size).toBe(1);
    expect(sends).toBe(0);
  });

  it("Decline stores its reason and reads it back, for every reason; nothing is sent", async () => {
    for (const reason of DECLINE_REASONS) {
      const r = recording();
      expect(await r.act("request_decline", { reason })).toContain("triage=decline&");
      expect(r.rows).toHaveLength(1);
      expect(r.rows[0]).toMatchObject({ action: "request.decline", target: key, detail: { by: "Test Operator", reason } });
      expect(await r.state()).toMatchObject({ status: "declined", declineReason: reason });
    }
    expect(sends).toBe(0);
  });

  it("Decline with no reason, free text or a close-only reason records nothing", async () => {
    const r = recording();
    for (const reason of ["", "they said call 555", "no_reply"]) expect(await r.act("request_decline", { reason })).toContain("triage=no_decline_reason");
    expect(r.rows).toEqual([]);
  });

  it("a trade request, an interest submission, an unreadable Other request and a missing one are refused", async () => {
    const r = recording();
    const unreadable: Partial<IntakeWriteDeps> = { prospect: { ...prospectDeps(), reader: { listForOps: async () => [{ ...OTHER, error: "bad row" } as StoredIntake] } } };
    for (const action of ["request_accept", "request_decline"]) {
      const reason = "cannot_build";
      expect(await r.act(action, { reason, request: `start:${TRADE.id}` })).toContain("triage=not_other");
      expect(await r.act(action, { reason, request: `interest:${INTEREST.file}` })).toContain("triage=not_other");
      expect(await r.act(action, { reason }, unreadable)).toContain("triage=not_other");
      expect(await r.act(action, { reason, request: "start:gone" })).toContain("triage=no_request");
    }
    expect(r.rows).toEqual([]);
  });

  it("a stale page cannot decide over a decline, a close, a link, or accept twice", async () => {
    for (const [first, fields] of [
      ["request_decline", { reason: "not_allowed" }],
      ["request_close", { reason: "withdrawn" }],
      ["request_link", { slug: BUSINESS.slug }],
    ] as const) {
      const r = recording();
      await r.act(first, fields);
      expect(await r.act("request_accept")).toContain("triage=already_decided");
      expect(await r.act("request_decline", { reason: "cannot_build" })).toContain("triage=already_decided");
      expect(r.rows).toHaveLength(1);
    }
    const r = recording();
    await r.act("request_accept");
    expect(await r.act("request_accept")).toContain("triage=already_decided");
    expect(r.rows).toHaveLength(1);
  });

  it("accept then decline then reopen returns to accepted, with the whole history kept", async () => {
    const r = recording();
    await r.act("request_research");
    await r.act("request_accept");
    await r.act("request_decline", { reason: "outside_area" });
    await r.act("request_reopen");
    const s = await r.state();
    expect(s).toMatchObject({ status: "accepted" });
    expect(s?.declineReason).toBeUndefined();
    expect(s?.events.map((e) => e.action)).toEqual(["research", "accept", "decline", "reopen"]);
  });

  for (const [action, fields] of [
    ["request_close", { reason: "duplicate" }],
    ["request_link", { slug: BUSINESS.slug }],
  ] as const) {
    const done = action === "request_close" ? { status: "closed", closeReason: "duplicate" } : { status: "linked", slug: BUSINESS.slug };

    it(`a stale ${action} on a declined request records nothing, says so, and Reopen still works`, async () => {
      const r = recording();
      await r.act("request_accept");
      await r.act("request_decline", { reason: "outside_area" });
      expect(await r.act(action, fields)).toBe(`http://localhost:3000/ops/requests?triage=still_declined&filter=all#req-start-${OTHER.id}`);
      expect(r.rows).toHaveLength(2);
      expect(await r.state()).toMatchObject({ status: "declined", declineReason: "outside_area", slug: null });
      await r.act("request_reopen");
      expect(await r.state()).toMatchObject({ status: "accepted", slug: null });
      expect(await r.act(action, fields)).toContain(`triage=${action.replace("request_", "")}&`);
      expect(await r.state()).toMatchObject(done);
      expect(sends).toBe(0);
    });

    it(`${action} works as before on an Other request that is new, researching or accepted`, async () => {
      for (const before of [[], ["request_research"], ["request_accept"]]) {
        const r = recording();
        for (const b of before) await r.act(b);
        expect(await r.act(action, fields)).toContain(`triage=${action.replace("request_", "")}&`);
        expect(await r.state()).toMatchObject(done);
      }
    });

    it(`${action} with no readable ledger: refused on an Other or unreadable request, unchanged on a trade or interest one`, async () => {
      const unreadable = { prospect: { ...prospectDeps(), reader: { listForOps: async () => [{ ...OTHER, trade: "" as StoredIntake["trade"], error: "bad row" }] } } };
      const broken = { list: async () => { throw new Error("down"); } };
      for (const ledger of [() => null, () => broken]) {
        const r = recording();
        expect(await r.act(action, fields, { ledger })).toContain("triage=unavailable");
        expect(await r.act(action, fields, { ledger, ...unreadable })).toContain("triage=unavailable");
        expect(r.rows).toEqual([]);
        for (const request of [`start:${TRADE.id}`, `interest:${INTEREST.file}`]) expect(await r.act(action, { ...fields, request }, { ledger })).toContain(`triage=${action.replace("request_", "")}&`);
        expect(r.rows).toHaveLength(2);
      }
    });

    it(`a stale ${action} on a declined request whose row no longer reads is refused too`, async () => {
      const r = recording();
      await r.act("request_decline", { reason: "not_allowed" });
      const unreadable = { prospect: { ...prospectDeps(), reader: { listForOps: async () => [{ ...OTHER, trade: "" as StoredIntake["trade"], error: "bad row" }] } } };
      expect(await r.act(action, fields, unreadable)).toContain("triage=still_declined");
      expect(r.rows).toHaveLength(1);
    });
  }

  it("Create on a declined Other request is refused, writes nothing and leaves the decline", async () => {
    const r = recording();
    await r.act("request_decline", { reason: "not_allowed" });
    expect(await r.act("create_prospect", { request: OTHER.id })).toBe("http://localhost:3000/ops/requests?create=no_pack");
    expect(r.rows).toHaveLength(1);
    expect(store.size).toBe(1);
    expect(await r.state()).toMatchObject({ status: "declined", declineReason: "not_allowed" });
  });

  it("no ledger, a ledger that cannot be read, and a row that does not land each report nothing recorded", async () => {
    const r = recording();
    expect(await r.act("request_accept", {}, { ledger: () => null })).toContain("triage=unavailable");
    const broken = { list: async () => { throw new Error("down"); } };
    expect(await r.act("request_decline", { reason: "not_allowed" }, { ledger: () => broken })).toContain("triage=unavailable");
    expect(r.rows).toEqual([]);
    installOpsAccounts({ ...inMemoryOpsAccounts(), appendAudit: async () => { throw new Error("down"); } });
    expect(await r.act("request_accept")).toContain("triage=not_recorded");
    expect(await r.act("request_decline", { reason: "not_allowed" })).toContain("triage=not_recorded");
  });

  it("a bad CSRF token or a foreign origin is refused before anything is written", async () => {
    const r = recording();
    const good = { ...deps(), ledger: () => r.ledger };
    const bad = new NextRequest("http://localhost/control/ops/intake/act", {
      method: "POST",
      headers: { host: "localhost:3000", origin: "http://localhost:3000", "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ action: "request_accept", request: key, csrf: "nope" }).toString(),
    });
    expect((await applyIntakeWrite(bad, GATE, good)).status).toBe(400);
    const foreign = req({ action: "request_accept", request: key });
    foreign.headers.set("origin", "https://evil.test");
    expect((await applyIntakeWrite(foreign, GATE, good)).status).toBe(400);
    expect(r.rows).toEqual([]);
  });
});
