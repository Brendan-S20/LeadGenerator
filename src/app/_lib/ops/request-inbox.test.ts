import { describe, expect, it } from "vitest";
import type { StoredIntake } from "@/app/_lib/intake/store";
import type { LedgerRow } from "./customer-write";
import {
  domainKey,
  filterRows,
  foldTriage,
  fromIntake,
  fromInterest,
  inboxFilterOf,
  inboxRows,
  matchBusinesses,
  nameKey,
  parseRequestKey,
  requestKey,
  requestsForSlug,
  triageByKey,
  triageEventOf,
  type BusinessIndexEntry,
} from "./request-inbox";

/** Issue #170: the Requests inbox model. Made-up TEST businesses only. */

const BASE: StoredIntake = {
  id: "req-1",
  error: null,
  submittedAt: "2026-11-13T15:00:00.000Z",
  businessName: "Test Harbor Plumbing, LLC",
  trade: "plumbing",
  website: "https://www.harborplumbing.test/about",
  ownerName: "Test Owner",
  email: "owner@gmail.com",
  phone: "1-616-555-0100",
  acceptsTexts: false,
  city: "Holland",
  state: "MI",
  towns: [],
  services: ["Drains"],
  hours: null,
  emergency: null,
  license: null,
  notes: null,
  consentEmail: true,
} as StoredIntake;

const OTHER = { ...BASE, id: "req-2", businessName: "Test Paws", trade: "other: Dog grooming", phone: "6165550199", website: null } as unknown as StoredIntake;

const INDEX: BusinessIndexEntry[] = [
  { slug: "test-harbor-plumbing", name: "Test Harbor Plumbing", phone: "(616) 555-0100", domains: ["harborplumbing.test"] },
  { slug: "test-other-co", name: "Test Other Co", phone: "(616) 555-0177", domains: ["owner@gmail.com"] },
];

const row = (action: string, target: string | null, detail: Record<string, unknown> | null, at: string): LedgerRow => ({ action, target, detail, at });

describe("request keys", () => {
  it("round-trip, and refuse anything else", () => {
    expect(parseRequestKey(requestKey("start", "abc-1.json"))).toEqual({ kind: "start", id: "abc-1.json" });
    for (const bad of ["start:", "lead:x", "start:../x", "x", null, "interest:a b"]) expect(parseRequestKey(bad)).toBeNull();
  });
});

describe("a stored request in the inbox", () => {
  it("a trade request carries its pack; an Other request its own words and no pack; an interest submission no trade", () => {
    expect(fromIntake(BASE).trade).toEqual({ kind: "trade", label: "Plumbing", pack: "trades_emergency" });
    expect(fromIntake(OTHER).trade).toEqual({ kind: "other", description: "Dog grooming" });
    expect(fromInterest({ file: "f.json", businessName: "B", email: "e@x.test", submittedAt: "2026-11-01T00:00:00.000Z", error: null }).trade).toEqual({ kind: "none" });
  });
});

describe("triage folded from the ledger (ADR-0065)", () => {
  const key = "start:req-1";
  it("reads each act, ignores rows it does not own, and keeps the history after a link", () => {
    const state = triageByKey([
      row("request.link", key, { by: "Ann", slug: "test-harbor-plumbing" }, "2026-11-14T10:00:00.000Z"),
      row("request.research", key, { by: "Ann" }, "2026-11-13T16:00:00.000Z"),
      row("request.close", key, { by: "Ann", reason: "free text" }, "2026-11-14T11:00:00.000Z"),
      row("request.link", key, { by: "Ann", slug: "Not A Slug" }, "2026-11-14T12:00:00.000Z"),
      row("stock.approve", key, null, "2026-11-14T12:00:00.000Z"),
    ]).get(key);
    expect(state).toMatchObject({ status: "linked", assignee: "Ann", slug: "test-harbor-plumbing" });
    expect(state?.events.map((e) => e.action)).toEqual(["research", "link"]);
  });

  it("Create (#56's row) counts as created, keyed by its request id", () => {
    const found = triageEventOf(row("intake.create_prospect", "test-harbor-plumbing", { request: "req-1", pack: "trades_emergency" }, "2026-11-14T10:00:00.000Z"));
    expect(found).toMatchObject({ key, event: { action: "created", slug: "test-harbor-plumbing" } });
  });

  it("a reopen returns to where it stood before the close", () => {
    const at = (m: number) => new Date(Date.UTC(2026, 10, 14, 10, m)).toISOString();
    const s = foldTriage([
      { at: at(1), action: "research", by: "Ann", slug: null, reason: null },
      { at: at(2), action: "close", by: "Ann", slug: null, reason: "no_reply" },
      { at: at(3), action: "reopen", by: "Bo", slug: null, reason: null },
    ]);
    expect(s).toMatchObject({ status: "researching", assignee: "Ann" });
    expect(s.events).toHaveLength(3);
  });
});

describe("matching a request to a business we hold", () => {
  it("matches on name (company form ignored), phone and website domain; a shared mailbox domain is not a match", () => {
    expect(nameKey("Test Harbor Plumbing, LLC")).toBe(nameKey("test harbor plumbing"));
    expect(domainKey("https://www.HarborPlumbing.test/about?x=1")).toBe("harborplumbing.test");
    expect(domainKey("someone@gmail.com")).toBeNull();
    expect(matchBusinesses(fromIntake(BASE), INDEX)).toEqual([{ slug: "test-harbor-plumbing", name: "Test Harbor Plumbing", on: ["name", "phone", "domain"] }]);
  });

  it("an unreadable request matches nothing", () => {
    expect(matchBusinesses(fromIntake({ ...BASE, error: "bad" }), INDEX)).toEqual([]);
  });
});

describe("the inbox rows", () => {
  const now = new Date("2026-11-16T16:00:00.000Z");
  it("open first, overdue by the one business day target, with Create only for an open trade request", () => {
    const rows = inboxRows([fromIntake(BASE), fromIntake(OTHER)], new Map(), INDEX, now);
    const trade = rows.find((r) => r.request.id === "req-1");
    const other = rows.find((r) => r.request.id === "req-2");
    expect(trade).toMatchObject({ canCreate: true, overdue: true, due: "2026-11-16T15:00:00.000Z" });
    expect(other?.canCreate).toBe(false);
    expect(other?.nextStep).toContain("Manual review");
    expect(trade?.nextStep).toContain("already hold");
  });

  it("filters open, done, closed and all, and finds a business's linked requests", () => {
    const triage = triageByKey([row("request.link", "start:req-1", { by: "Ann", slug: "test-harbor-plumbing" }, "2026-11-14T10:00:00.000Z")]);
    const rows = inboxRows([fromIntake(BASE), fromIntake(OTHER)], triage, INDEX, now);
    expect(filterRows(rows, "open").map((r) => r.request.id)).toEqual(["req-2"]);
    expect(filterRows(rows, "done").map((r) => r.request.id)).toEqual(["req-1"]);
    expect(filterRows(rows, "closed")).toEqual([]);
    expect(filterRows(rows, "all")).toHaveLength(2);
    expect(requestsForSlug(rows, "test-harbor-plumbing").map((r) => r.request.id)).toEqual(["req-1"]);
    expect(rows.find((r) => r.request.id === "req-1")?.due).toBeNull();
    expect(inboxFilterOf("nonsense")).toBe("open");
  });
});

describe("an Other request's decision (issue #242)", () => {
  const key = "start:req-2";
  const now = new Date("2026-11-16T16:00:00.000Z");
  const stand = (...rows: LedgerRow[]) => inboxRows([fromIntake(BASE), fromIntake(OTHER)], triageByKey(rows), INDEX, now);
  const accept = row("request.accept", key, { by: "Ann" }, "2026-11-14T10:00:00.000Z");
  const decline = row("request.decline", key, { by: "Bo", reason: "cannot_build" }, "2026-11-14T11:00:00.000Z");

  it("is offered on an open Other request only", () => {
    const rows = stand();
    expect(rows.find((r) => r.request.id === "req-2")).toMatchObject({ canAccept: true, canDecline: true });
    expect(rows.find((r) => r.request.id === "req-1")).toMatchObject({ canAccept: false, canDecline: false });
    const unreadable = inboxRows([fromIntake({ ...OTHER, error: "bad" })], new Map(), INDEX, now);
    expect(unreadable[0]).toMatchObject({ canAccept: false, canDecline: false });
  });

  it("accepted stays open with its due time and can still be declined; declined is under closed with no due time", () => {
    const accepted = stand(accept).find((r) => r.request.id === "req-2");
    expect(accepted).toMatchObject({ triage: { status: "accepted" }, canAccept: false, canDecline: true, canCreate: false });
    expect(accepted?.due).not.toBeNull();
    expect(filterRows(stand(accept), "open").map((r) => r.request.id)).toContain("req-2");
    const rows = stand(accept, decline);
    expect(filterRows(rows, "closed").map((r) => r.request.id)).toEqual(["req-2"]);
    expect(filterRows(rows, "open").map((r) => r.request.id)).toEqual(["req-1"]);
    expect(rows.find((r) => r.request.id === "req-2")).toMatchObject({ due: null, canAccept: false, canDecline: false });
  });

  it("a decline row with no known reason, or a decision on an interest submission, is not read", () => {
    expect(triageEventOf(row("request.decline", key, { reason: "free text" }, now.toISOString()))).toBeNull();
    expect(triageEventOf(row("request.accept", "interest:f.json", null, now.toISOString()))).toBeNull();
  });

  it("a late accept or close does not overwrite a decline", () => {
    const s = triageByKey([
      decline,
      row("request.accept", key, { by: "Ann" }, "2026-11-14T12:00:00.000Z"),
      row("request.close", key, { by: "Ann", reason: "duplicate" }, "2026-11-14T13:00:00.000Z"),
    ]).get(key);
    expect(s).toMatchObject({ status: "declined", declineReason: "cannot_build" });
  });

  it("a late close, link or create row does not overwrite a decline, and Reopen still undoes it", () => {
    const late = [
      row("request.close", key, { by: "Ann", reason: "duplicate" }, "2026-11-14T13:00:00.000Z"),
      row("request.link", key, { by: "Ann", slug: "harbor-plumbing" }, "2026-11-14T13:00:00.000Z"),
      row("intake.create_prospect", "harbor-plumbing", { request: "req-2" }, "2026-11-14T13:00:00.000Z"),
    ];
    for (const l of late) {
      const held = triageByKey([accept, decline, l]).get(key);
      expect(held).toMatchObject({ status: "declined", declineReason: "cannot_build", slug: null });
      expect(held?.events).toHaveLength(3);
      const reopened = triageByKey([accept, decline, l, row("request.reopen", key, { by: "Ann" }, "2026-11-14T14:00:00.000Z")]).get(key);
      expect(reopened).toMatchObject({ status: "accepted", slug: null });
      expect(reopened?.declineReason).toBeUndefined();
    }
  });

  it("close, link and create still land on a request that is not declined, and again after a reopen", () => {
    const reopen = row("request.reopen", key, { by: "Ann" }, "2026-11-14T11:30:00.000Z");
    const link = row("request.link", key, { by: "Ann", slug: "harbor-plumbing" }, "2026-11-14T13:00:00.000Z");
    const close = row("request.close", key, { by: "Ann", reason: "duplicate" }, "2026-11-14T13:00:00.000Z");
    const create = row("intake.create_prospect", "harbor-plumbing", { request: "req-2" }, "2026-11-14T13:00:00.000Z");
    for (const before of [[], [accept], [accept, decline, reopen]]) {
      expect(triageByKey([...before, link]).get(key)).toMatchObject({ status: "linked", slug: "harbor-plumbing" });
      expect(triageByKey([...before, close]).get(key)).toMatchObject({ status: "closed", closeReason: "duplicate" });
      expect(triageByKey([...before, create]).get(key)).toMatchObject({ status: "created", slug: "harbor-plumbing" });
    }
  });
});
