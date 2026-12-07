import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * The fact edit write handler at its enforcement point (issue #99, ADR-0039,
 * INV-28 clause 5 allowlist). These are gate tests and do not get skipped.
 *
 * THE MUTATION PROOF. The first `describe` proves a read-only OPS_TOKEN
 * session reaching each verb is refused with the 404 and mutates nothing: the
 * facts keep their digest, no ledger row, no resolved report, no ops_audit
 * row. The real route runs, so the only thing between a read-only session and
 * a write is `requireWriteOperator` as the route's first statement. To prove
 * the test bites, change it to `requireOperator` in `route.ts` and forge the
 * gate: the read-only session then edits the facts and these go red.
 *
 * Files mode throughout, every store rooted in a temp directory.
 */

const shared = vi.hoisted(() => ({ cookie: undefined as string | undefined }));

vi.mock("next/headers", () => ({
  cookies: () =>
    Promise.resolve({
      get: (name: string) =>
        name === "nl_ops_session" && shared.cookie !== undefined ? { name, value: shared.cookie } : undefined,
    }),
}));

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

const pinnedBackend = vi.hoisted(() => {
  const previous = process.env.DATA_BACKEND;
  process.env.DATA_BACKEND = "files";
  return previous;
});

import { GET, POST } from "./route";
import { POST as CHANGE_REQUEST_POST } from "../../change-requests/act/route";
import { hashOperatorSecret, mintOperatorSession, mintWriteSession, OPS_SESSION_COOKIE, OPS_SESSION_MAX_AGE_SECONDS } from "@/app/_lib/ops/gate";
import { opsCsrfToken } from "@/app/_lib/ops/csrf";
import { installOpsAccounts, inMemoryOpsAccounts, type OpsAuditEntry } from "@/app/_lib/ops/accounts-db";
import { emptySubscription, overwriteSubscription } from "@/app/_lib/billing/store";
import { BusinessFacts } from "@/lib/schemas/site";
import { loadProspect, saveProspect, type ServedSite } from "@/app/_lib/sites/store";
import { factsDigest } from "@/app/_lib/sites/inputs";
import { attestationStoreFor, currentConfirmation, recordConfirmation } from "@/app/_lib/sites/attestations";
import { factEditStore } from "@/app/_lib/ops/fact-edit-store";
import { loadFactEditView } from "@/app/_lib/ops/fact-edit-view";
import { formatField, paidTenantHeld } from "@/app/_lib/ops/fact-edit";
import { loadFactsGate } from "@/app/_lib/accounts/fact-confirm";
import { memoryChangeRequests, installMemoryChangeRequestsForTests } from "@/app/_lib/change-requests/memory";
import { listOpenChangeRequests, listRecentDoneChangeRequests } from "@/app/_lib/ops/change-requests";

const TOKEN = "o".repeat(32);
const SECRET = "z".repeat(40);
const SLUG = "vandenberg-roofing";
const OTHER = "alpha-roofing";
const FIXTURE = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing/facts.json");
const saved = { token: process.env.OPS_TOKEN, secret: process.env.OPS_SESSION_SIGNING_SECRET };
const ENV_DIRS = ["NORTHLIGHT_PROSPECTS_DIR", "NORTHLIGHT_SITES_DIR", "NORTHLIGHT_FACT_CONFIRM_DIR", "NORTHLIGHT_SUBSCRIPTIONS_DIR"] as const;
const savedDirs = Object.fromEntries(ENV_DIRS.map((k) => [k, process.env[k]]));

let dir: string;
let auditRows: OpsAuditEntry[];
let writeCookie: string;

function fixtureFacts(): BusinessFacts {
  return BusinessFacts.parse(JSON.parse(readFileSync(FIXTURE, "utf8")) as unknown);
}

async function digestNow(slug = SLUG): Promise<string> {
  return factsDigest((await loadProspect(slug))!.facts);
}

function actReq(cookie: string | undefined, fields: Record<string, string>, path = "facts", origin = "http://localhost:3000"): NextRequest {
  const headers: Record<string, string> = { host: "localhost:3000", "content-type": "application/x-www-form-urlencoded", origin };
  if (cookie !== undefined) headers.cookie = `${OPS_SESSION_COOKIE}=${cookie}`;
  return new NextRequest(`http://localhost/control/ops/${path}/act`, { method: "POST", headers, body: new URLSearchParams(fields).toString() });
}

/** The edit form as the page draws it, with `changes` typed over it. */
async function editFields(changes: Record<string, string>, extra: Record<string, string> = {}, cookie = writeCookie): Promise<Record<string, string>> {
  const facts = (await loadProspect(SLUG))!.facts;
  return {
    action: "edit",
    slug: SLUG,
    csrf: opsCsrfToken(cookie) as string,
    factsVersion: factsDigest(facts),
    typedSlug: SLUG,
    source: "business_website",
    f_phone: formatField(facts, "phone"),
    f_hours: formatField(facts, "hours"),
    f_services: formatField(facts, "services"),
    f_serviceArea: formatField(facts, "serviceArea"),
    ...Object.fromEntries(Object.entries(changes).map(([k, v]) => [`f_${k}`, v])),
    ...extra,
  };
}

async function post(fields: Record<string, string>, cookie = writeCookie): Promise<Response> {
  shared.cookie = cookie;
  return POST(actReq(cookie, fields));
}

const readCookie = () => (mintOperatorSession({ env: { OPS_TOKEN: TOKEN } }) as { value: string }).value;

beforeEach(async () => {
  process.env.OPS_TOKEN = TOKEN;
  process.env.OPS_SESSION_SIGNING_SECRET = SECRET;
  dir = mkdtempSync(join(tmpdir(), "northlight-factedit-"));
  process.env.NORTHLIGHT_PROSPECTS_DIR = join(dir, "prospects");
  process.env.NORTHLIGHT_SITES_DIR = join(dir, "sites");
  process.env.NORTHLIGHT_FACT_CONFIRM_DIR = join(dir, "facts");
  process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR = join(dir, "subscriptions");
  installMemoryChangeRequestsForTests(null);
  await saveProspect({ slug: SLUG, facts: fixtureFacts() });
  await saveProspect({ slug: OTHER, facts: { ...fixtureFacts(), displayName: "Alpha Roofing", legalName: "Alpha Roofing LLC" } });

  const base = inMemoryOpsAccounts();
  const op = await base.createOperator({ displayName: "Dana Ops", secretScrypt: hashOperatorSecret("river maple nine here") });
  const session = await base.insertWriteSession({ operatorId: op.id, expiresAt: new Date(Date.now() + OPS_SESSION_MAX_AGE_SECONDS * 1000) });
  writeCookie = (mintWriteSession({ sessionId: session.id, expiresAt: new Date(session.expiresAt) }) as { value: string }).value;
  auditRows = [];
  installOpsAccounts({ ...base, appendAudit: async (e) => { auditRows.push(e); await base.appendAudit(e); } });
});

afterEach(() => {
  installOpsAccounts(null);
  installMemoryChangeRequestsForTests(null);
  shared.cookie = undefined;
  rmSync(dir, { recursive: true, force: true });
  for (const k of ENV_DIRS) {
    if (savedDirs[k] === undefined) delete process.env[k];
    else process.env[k] = savedDirs[k];
  }
  if (saved.token === undefined) delete process.env.OPS_TOKEN;
  else process.env.OPS_TOKEN = saved.token;
  if (saved.secret === undefined) delete process.env.OPS_SESSION_SIGNING_SECRET;
  else process.env.OPS_SESSION_SIGNING_SECRET = saved.secret;
  if (pinnedBackend === undefined) delete process.env.DATA_BACKEND;
  else process.env.DATA_BACKEND = pinnedBackend;
});

describe("MUTATION PROOF: a read-only session cannot reach a fact write", () => {
  it("refuses an edit from an OPS_TOKEN read-only session and mutates nothing", async () => {
    const cookie = readCookie();
    const before = await digestNow();
    const fields = await editFields({ phone: "(313) 555-0100" }, {}, cookie);
    await expect(post(fields, cookie)).rejects.toThrow("NEXT_NOT_FOUND");
    expect(await digestNow()).toBe(before);
    expect(await factEditStore().listBySlug(SLUG)).toEqual([]);
    expect(auditRows).toEqual([]);
  });

  it("refuses a report resolution from a read-only session and leaves it open", async () => {
    await overwriteSubscription({ ...emptySubscription(SLUG), state: "claimed" });
    const store = attestationStoreFor()!;
    const report = await store.corrections.insert(SLUG, {
      factsVersion: await digestNow(),
      fields: ["phone"],
      note: "The number changed.",
      reportedBy: "acct_owner",
      reportedAt: new Date().toISOString(),
    });
    const cookie = readCookie();
    const fields = { action: "resolve_correction", slug: SLUG, id: report.id, resolution: "no_change_needed", confirm: "1", csrf: opsCsrfToken(cookie) as string };
    await expect(post(fields, cookie)).rejects.toThrow("NEXT_NOT_FOUND");
    expect((await store.corrections.listBySlug(SLUG))[0]!.resolvedAt).toBeNull();
    expect(auditRows).toEqual([]);
  });

  it("refuses with no session at all, and GET is the same 404", async () => {
    shared.cookie = undefined;
    await expect(POST(actReq(undefined, { action: "edit", slug: SLUG }))).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(GET()).rejects.toThrow("NEXT_NOT_FOUND");
    shared.cookie = writeCookie;
    const res = await GET();
    expect(res.status).toBe(404);
  });
});

describe("CSRF and the typed confirm", () => {
  it("refuses a missing or wrong CSRF token with the 404 and writes nothing", async () => {
    const before = await digestNow();
    const fields = await editFields({ phone: "(313) 555-0100" });
    expect((await post({ ...fields, csrf: "" })).status).toBe(404);
    expect((await post({ ...fields, csrf: "x".repeat(43) })).status).toBe(404);
    expect(await digestNow()).toBe(before);
    expect(auditRows).toEqual([]);
  });

  it("refuses a cross-origin post", async () => {
    shared.cookie = writeCookie;
    const fields = await editFields({ phone: "(313) 555-0100" });
    expect((await POST(actReq(writeCookie, fields, "facts", "https://evil.example"))).status).toBe(404);
    expect(await factEditStore().listBySlug(SLUG)).toEqual([]);
  });

  it("a typed slug that does not match saves nothing and says so", async () => {
    const before = await digestNow();
    const res = await post(await editFields({ phone: "(313) 555-0100" }, { typedSlug: "vandenberg" }));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toContain(`/ops/prospects/${SLUG}?facts=confirm_mismatch#facts`);
    expect(await digestNow()).toBe(before);
    expect(await factEditStore().listBySlug(SLUG)).toEqual([]);
    expect(auditRows).toEqual([]);
  });

  it("a form drawn from older facts saves nothing", async () => {
    const fields = await editFields({ phone: "(313) 555-0100" }, { factsVersion: "0".repeat(64) });
    const res = await post(fields);
    expect(res.headers.get("location")).toContain("facts=stale_form");
    expect(await factEditStore().listBySlug(SLUG)).toEqual([]);
  });
});

describe("before a claim: the preview record, public facts, a named source", () => {
  it("edits the phone and the services, records the field names only, and offers Regenerate", async () => {
    const before = await digestNow();
    const res = await post(await editFields({ phone: "(313) 555-0100", services: "Roof replacement: Full tear-off\nGutters" }));
    expect(res.status).toBe(303);
    const location = res.headers.get("location")!;
    expect(location).toMatch(/facts=saved&edit=[0-9a-f-]{36}#facts$/);

    const facts = (await loadProspect(SLUG))!.facts;
    expect(facts.phone).toBe("(313) 555-0100");
    expect(facts.services).toEqual([{ name: "Roof replacement", description: "Full tear-off" }, { name: "Gutters" }]);
    expect(facts.serviceArea).toEqual(fixtureFacts().serviceArea);

    const [edit] = await factEditStore().listBySlug(SLUG);
    expect(edit).toMatchObject({ stage: "pre_claim", source: "business_website", fields: ["phone", "services"], factsBefore: before, factsAfter: factsDigest(facts), operatorName: "Dana Ops" });

    expect(auditRows).toHaveLength(1);
    expect(auditRows[0]).toMatchObject({ action: "facts.edit", target: SLUG });
    const detail = JSON.stringify(auditRows[0]!.detail);
    expect(detail).toContain('"fields":["phone","services"]');
    // No values in the audit row.
    expect(detail).not.toContain("555-0100");
    expect(detail).not.toContain("Roof replacement");

    const view = await loadFactEditView(SLUG);
    expect(view.kind === "ready" && view.history?.[0]?.placement).toBe("current");
  });

  it("refuses an owner-only fact and an owner source before a claim", async () => {
    const warranty = await post(await editFields({}, { f_warranty: "Lifetime" }));
    expect(warranty.headers.get("location")).toContain("facts=field_not_editable");
    const source = await post(await editFields({ phone: "(313) 555-0100" }, { source: "owner_contact" }));
    expect(source.headers.get("location")).toContain("facts=source_not_allowed");
    const none = await post(await editFields({ phone: "(313) 555-0100" }, { source: "" }));
    expect(none.headers.get("location")).toContain("facts=source_not_allowed");
    expect(await factEditStore().listBySlug(SLUG)).toEqual([]);
  });

  it("refuses a value out of form and an unchanged form", async () => {
    expect((await post(await editFields({ phone: "call us" }))).headers.get("location")).toContain("facts=invalid_value");
    expect((await post(await editFields({ hours: "mon" }))).headers.get("location")).toContain("facts=invalid_value");
    expect((await post(await editFields({}))).headers.get("location")).toContain("facts=no_change");
    expect(await factEditStore().listBySlug(SLUG)).toEqual([]);
  });
});

describe("after a claim: a recorded correction, and the owner's review goes stale", () => {
  async function claimAndConfirm(): Promise<{ before: string; served: ServedSite }> {
    await overwriteSubscription({ ...emptySubscription(SLUG), state: "claimed" });
    const facts = (await loadProspect(SLUG))!.facts;
    const before = factsDigest(facts);
    await recordConfirmation(SLUG, { facts, factsVersion: before, actor: "acct_owner", wording: "These facts are right." }, attestationStoreFor()!);
    const served = { ref: "r1", pages: {}, generation: {} as never, inputs: { factsSha256: before } as never };
    return { before, served };
  }

  it("an edit voids the owner's confirmation: needs a rebuild, then the owner confirms again", async () => {
    const { before, served } = await claimAndConfirm();
    const gateDeps = (factsSha256: string) => ({ readServedSite: async () => ({ ...served, inputs: { factsSha256 } as never }) });
    expect((await loadFactsGate(SLUG, gateDeps(before))).kind).toBe("confirmed");

    const res = await post(await editFields({ phone: "(313) 555-0100" }, { source: "owner_contact" }));
    expect(res.headers.get("location")).toContain("facts=saved");
    const after = await digestNow();
    const [edit] = await factEditStore().listBySlug(SLUG);
    expect(edit).toMatchObject({ stage: "post_claim", source: "owner_contact", fields: ["phone"] });

    // The old site no longer matches: the review is stale until a rebuild.
    const stale = await loadFactsGate(SLUG, gateDeps(before));
    expect(stale).toEqual({ kind: "unavailable", reason: "site_out_of_date" });
    // Rebuilt from the new facts: the owner is asked again. Nothing confirmed for them.
    expect((await loadFactsGate(SLUG, gateDeps(after))).kind).toBe("needs_confirmation");
    const facts = (await loadProspect(SLUG))!.facts;
    expect(currentConfirmation(await attestationStoreFor()!.attestations.listBySlug(SLUG), facts, after)).toBeNull();

    const view = await loadFactEditView(SLUG, { gate: (s) => loadFactsGate(s, gateDeps(before)), publish: async () => "current" });
    expect(view.kind === "ready" && view.owner?.facts).toBe("needs_rebuild");
  });

  it("an edit answering the owner's report resolves it as facts_updated under the operator's name", async () => {
    await claimAndConfirm();
    const store = attestationStoreFor()!;
    const report = await store.corrections.insert(SLUG, {
      factsVersion: await digestNow(),
      fields: ["phone"],
      note: "New number.",
      reportedBy: "acct_owner",
      reportedAt: new Date().toISOString(),
    });
    const res = await post(await editFields({ phone: "(313) 555-0100" }, { source: "owner_correction", correctionId: report.id }));
    expect(res.headers.get("location")).toContain("facts=saved");
    const [resolved] = await store.corrections.listBySlug(SLUG);
    expect(resolved).toMatchObject({ resolution: "facts_updated", resolvedBy: "Dana Ops" });
    expect((await factEditStore().listBySlug(SLUG))[0]!.correctionId).toBe(report.id);
  });

  it("owner_correction without an open report of this tenant saves nothing", async () => {
    await claimAndConfirm();
    const other = await attestationStoreFor()!.corrections.insert(OTHER, {
      factsVersion: "a".repeat(64),
      fields: ["phone"],
      note: "",
      reportedBy: "acct_other",
      reportedAt: new Date().toISOString(),
    });
    const before = await digestNow();
    const res = await post(await editFields({ phone: "(313) 555-0100" }, { source: "owner_correction", correctionId: other.id }));
    expect(res.headers.get("location")).toContain("facts=correction_not_open");
    expect(await digestNow()).toBe(before);
  });

  it("resolves a report in the browser with no change needed, replacing the CLI", async () => {
    await claimAndConfirm();
    const store = attestationStoreFor()!;
    const report = await store.corrections.insert(SLUG, {
      factsVersion: await digestNow(),
      fields: ["hours"],
      note: "",
      reportedBy: "acct_owner",
      reportedAt: new Date().toISOString(),
    });
    const base = { action: "resolve_correction", slug: SLUG, id: report.id, resolution: "no_change_needed", csrf: opsCsrfToken(writeCookie) as string };
    expect((await post(base)).headers.get("location")).toContain("facts=resolve_unconfirmed");
    expect((await store.corrections.listBySlug(SLUG))[0]!.resolvedAt).toBeNull();
    const res = await post({ ...base, confirm: "1" });
    expect(res.headers.get("location")).toContain("facts=resolved_no_change_needed");
    expect((await store.corrections.listBySlug(SLUG))[0]).toMatchObject({ resolution: "no_change_needed", resolvedBy: "Dana Ops" });
    expect(auditRows.at(-1)).toMatchObject({ action: "facts.resolve_correction", target: SLUG, detail: { id: report.id, resolution: "no_change_needed", fields: ["hours"] } });
  });

  it("a report naming the practice area resolves only with a named source", async () => {
    await claimAndConfirm();
    const store = attestationStoreFor()!;
    const report = await store.corrections.insert(SLUG, {
      factsVersion: await digestNow(),
      fields: ["practiceArea"],
      note: "",
      reportedBy: "acct_owner",
      reportedAt: new Date().toISOString(),
    });
    const base = { action: "resolve_correction", slug: SLUG, id: report.id, resolution: "no_change_needed", confirm: "1", csrf: opsCsrfToken(writeCookie) as string };
    expect((await post(base)).headers.get("location")).toContain("facts=correction_needs_source");
    expect((await store.corrections.listBySlug(SLUG))[0]!.resolvedAt).toBeNull();
  });
});

describe("INV-9 Option 1 (2026-10-29): a paid tenant's edit saves, the live site waits on a draft and the owner", () => {
  it.each(["active", "past_due", "canceled"] as const)("saves an edit on a %s tenant: one ledger row, no confirmation, the form drawn", async (state) => {
    await overwriteSubscription({ ...emptySubscription(SLUG), state, tier: "foundation", ownerEmail: "owner@vandenberg.example" });
    const facts = (await loadProspect(SLUG))!.facts;
    const before = factsDigest(facts);
    await recordConfirmation(SLUG, { facts, factsVersion: before, actor: "acct_owner", wording: "These facts are right." }, attestationStoreFor()!);

    const res = await post(await editFields({ phone: "(313) 555-0100" }, { source: "owner_contact" }));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toContain(`/ops/prospects/${SLUG}?facts=saved_paid&edit=`);
    const after = await digestNow();
    expect(after).not.toBe(before);
    const [edit] = await factEditStore().listBySlug(SLUG);
    expect(edit).toMatchObject({ stage: "post_claim", source: "owner_contact", fields: ["phone"], factsBefore: before, factsAfter: after });
    expect(auditRows.at(-1)).toMatchObject({ action: "facts.edit", target: SLUG, detail: { applied: true } });
    // Nothing confirms for the owner: the new facts are unconfirmed.
    const now = (await loadProspect(SLUG))!.facts;
    expect(currentConfirmation(await attestationStoreFor()!.attestations.listBySlug(SLUG), now, after)).toBeNull();

    const view = await loadFactEditView(SLUG, { draftStatus: async () => "needed" });
    expect(view.kind === "ready" && view.held).toBe(false);
    expect(view.kind === "ready" && view.paid).toBe(true);
    expect(view.kind === "ready" && view.draft).toBe("needed");
  });

  it("with the draft path off, the 2026-10-28 hold returns: refused before any ledger row or fact write", () => {
    for (const state of ["active", "past_due", "canceled"] as const) {
      expect(paidTenantHeld(state, false)).toBe(true);
      expect(paidTenantHeld(state, true)).toBe(false);
    }
    expect(paidTenantHeld("claimed", false)).toBe(false);
    expect(paidTenantHeld("none", false)).toBe(false);
  });

  it("resolving an owner's report on a paid tenant stays ungated: it changes no fact", async () => {
    await overwriteSubscription({ ...emptySubscription(SLUG), state: "active", tier: "foundation", ownerEmail: "owner@vandenberg.example" });
    const store = attestationStoreFor()!;
    const before = await digestNow();
    const report = await store.corrections.insert(SLUG, { factsVersion: before, fields: ["hours"], note: "", reportedBy: "acct_owner", reportedAt: new Date().toISOString() });
    const res = await post({ action: "resolve_correction", slug: SLUG, id: report.id, resolution: "no_change_needed", confirm: "1", csrf: opsCsrfToken(writeCookie) as string });
    expect(res.headers.get("location")).toContain("facts=resolved_no_change_needed");
    expect(await digestNow()).toBe(before);
    expect(await factEditStore().listBySlug(SLUG)).toEqual([]);
  });

  it("a claimed-unpaid tenant is unchanged: saved, never paid, no draft (#110)", async () => {
    await overwriteSubscription({ ...emptySubscription(SLUG), state: "claimed" });
    const res = await post(await editFields({ phone: "(313) 555-0100" }, { source: "owner_contact" }));
    expect(res.headers.get("location")).toContain("facts=saved&");
    const view = await loadFactEditView(SLUG);
    expect(view.kind === "ready" && view.held).toBe(false);
    expect(view.kind === "ready" && view.paid).toBe(false);
    expect(view.kind === "ready" && view.draft).toBeNull();
  });
});

// The link is exercised on a claimed-unpaid tenant. In production a change
// request exists only on an active or past-due plan, which Option 1
// (2026-10-29) opened to edits, so this path is reachable now.
describe("a change request, the edit that answers it, and Mark done", () => {
  it("links the request to the edit, and Mark done records which edit closed it", async () => {
    await overwriteSubscription({ ...emptySubscription(SLUG), state: "claimed", ownerEmail: "owner@vandenberg.example" });
    const request = await memoryChangeRequests().insert(SLUG, {
      requestedBy: "acct_owner",
      summary: "Our phone number changed",
      pagePath: "/",
      detail: null,
      requestedAt: new Date(),
    });

    const res = await post(await editFields({ phone: "(313) 555-0100" }, { source: "owner_change_request", changeRequestId: request.id }));
    expect(res.headers.get("location")).toContain("facts=saved");
    const [edit] = await factEditStore().listBySlug(SLUG);
    expect(edit!.changeRequestId).toBe(request.id);

    const open = await listOpenChangeRequests({ tierFor: async () => "foundation" });
    expect(open.find((r) => r.request.id === request.id)?.edits.map((e) => e.id)).toEqual([edit!.id]);

    shared.cookie = writeCookie;
    const csrf = opsCsrfToken(writeCookie) as string;
    // An edit that does not name this request cannot close it.
    const stray = await CHANGE_REQUEST_POST(actReq(writeCookie, { slug: SLUG, id: request.id, status: "done", editId: "00000000-0000-4000-8000-000000000001", csrf }, "change-requests"));
    expect(stray.status).toBe(400);
    const done = await CHANGE_REQUEST_POST(actReq(writeCookie, { slug: SLUG, id: request.id, status: "done", editId: edit!.id, csrf }, "change-requests"));
    expect(done.status).toBe(303);

    const recent = await listRecentDoneChangeRequests();
    expect(recent[0]?.request.id).toBe(request.id);
    expect(recent[0]?.closedBy?.id).toBe(edit!.id);
    expect(auditRows.at(-1)).toMatchObject({ action: "change_request.status", detail: { id: request.id, status: "done", editId: edit!.id } });
  });

  it("a change request of another tenant is not a link", async () => {
    await overwriteSubscription({ ...emptySubscription(SLUG), state: "claimed", ownerEmail: "owner@vandenberg.example" });
    const theirs = await memoryChangeRequests().insert(OTHER, { requestedBy: "acct_other", summary: "Change hours", pagePath: "/", detail: null, requestedAt: new Date() });
    const res = await post(await editFields({ phone: "(313) 555-0100" }, { source: "owner_change_request", changeRequestId: theirs.id }));
    expect(res.headers.get("location")).toContain("facts=change_request_not_open");
    expect(await factEditStore().listBySlug(SLUG)).toEqual([]);
  });
});

describe("structured fact inputs (issue #170): hours by day, service areas, services, licenses", () => {
  /** The form as the Facts tab draws it: every structured field, as the record holds it, with `patch` over it. */
  async function structuredForm(patch: (f: URLSearchParams) => void = () => undefined): Promise<URLSearchParams> {
    const facts = (await loadProspect(SLUG))!.facts;
    const f = new URLSearchParams({
      action: "edit",
      slug: SLUG,
      csrf: opsCsrfToken(writeCookie) as string,
      factsVersion: factsDigest(facts),
      typedSlug: SLUG,
      source: "business_website",
      f_phone: formatField(facts, "phone"),
      s_fields: "hours,serviceArea,services,licenses",
    });
    const days: Record<string, [string, string, string]> = {
      mon: ["open", "07:00", "17:00"], tue: ["open", "07:00", "17:00"], wed: ["open", "07:00", "17:00"], thu: ["open", "07:00", "17:00"],
      fri: ["open", "07:00", "16:00"], sat: ["keep", "", ""], sun: ["closed", "", ""],
    };
    for (const [day, [mode, open, close]] of Object.entries(days)) {
      f.set(`s_hours_${day}_mode`, mode);
      f.set(`s_hours_${day}_open`, open);
      f.set(`s_hours_${day}_close`, close);
    }
    for (const area of facts.serviceArea ?? []) f.append("s_area", area);
    f.append("s_area", "");
    for (const s of facts.services ?? []) {
      f.append("s_service_name", s.name);
      f.append("s_service_desc", s.description ?? "");
    }
    for (const l of facts.licenses ?? []) {
      f.append("s_license_kind", l.kind);
      f.append("s_license_number", l.number ?? "");
    }
    patch(f);
    return f;
  }

  async function send(f: URLSearchParams): Promise<string> {
    shared.cookie = writeCookie;
    const headers = { host: "localhost:3000", "content-type": "application/x-www-form-urlencoded", origin: "http://localhost:3000", cookie: `${OPS_SESSION_COOKIE}=${writeCookie}` };
    const res = await POST(new NextRequest("http://localhost/control/ops/facts/act", { method: "POST", headers, body: f.toString() }));
    expect(res.status).toBe(303);
    return res.headers.get("location") ?? "";
  }

  it("the form unchanged is no edit: untouched hours, kept days and lists come back as the record holds them", async () => {
    expect(await send(await structuredForm())).toContain("facts=no_change");
    expect(await factEditStore().listBySlug(SLUG)).toEqual([]);
  });

  it("saves day-by-day hours, a new area, a new service and a second license through the same edit act", async () => {
    const location = await send(
      await structuredForm((f) => {
        f.set("s_hours_sat_mode", "open");
        f.set("s_hours_sat_open", "08:00");
        f.set("s_hours_sat_close", "12:00");
        f.set("s_hours_sun_mode", "none");
        f.append("s_area", "Warren");
        f.append("s_service_name", "Skylights");
        f.append("s_service_desc", "Install and repair");
        f.append("s_license_kind", "Test Board License");
        f.append("s_license_number", "TB-0001");
      }),
    );
    expect(location).toMatch(/facts=saved&edit=/);
    const facts = (await loadProspect(SLUG))!.facts;
    // Issue #485: the picker saves HH:MM, clear 24 hour time for the site markup.
    expect(facts.hours).toEqual({ mon: "07:00-17:00", tue: "07:00-17:00", wed: "07:00-17:00", thu: "07:00-17:00", fri: "07:00-16:00", sat: "08:00-12:00" });
    expect(facts.serviceArea?.at(-1)).toBe("Warren");
    expect(facts.services?.at(-1)).toEqual({ name: "Skylights", description: "Install and repair" });
    expect(facts.licenses).toHaveLength(2);
    const [edit] = await factEditStore().listBySlug(SLUG);
    expect([...edit!.fields].sort()).toEqual(["hours", "licenses", "serviceArea", "services"]);
  });

  const refused: Array<[string, (f: URLSearchParams) => void]> = [
    ["hours_order", (f) => (f.set("s_hours_mon_open", "17:00"), f.set("s_hours_mon_close", "09:00"))],
    ["hours_order", (f) => (f.set("s_hours_mon_open", "09:00"), f.set("s_hours_mon_close", "09:00"))],
    ["hours_missing_time", (f) => f.set("s_hours_tue_close", "")],
    ["hours_bad_time", (f) => f.set("s_hours_wed_open", "25:00")],
    ["hours_bad_time", (f) => f.set("s_hours_wed_open", "7am")],
    ["hours_bad_mode", (f) => f.set("s_hours_thu_mode", "sometimes")],
    ["area_duplicate", (f) => f.append("s_area", "  eastpointe ")],
    ["area_bad", (f) => f.append("s_area", "<b>Detroit</b>")],
    ["service_duplicate", (f) => (f.append("s_service_name", "GUTTERS"), f.append("s_service_desc", ""))],
    ["service_bad", (f) => (f.append("s_service_name", ""), f.append("s_service_desc", "A description with no name"))],
    ["service_bad", (f) => (f.append("s_service_name", "Roofs: and more"), f.append("s_service_desc", ""))],
    ["license_duplicate", (f) => (f.append("s_license_kind", "Another kind"), f.append("s_license_number", "2102214887"))],
    ["license_bad", (f) => (f.append("s_license_kind", ""), f.append("s_license_number", "123"))],
    ["license_bad", (f) => (f.append("s_license_kind", "Test"), f.append("s_license_number", "12<3"))],
  ];

  for (const [code, patch] of refused) {
    it(`refuses ${code} before anything is written (${patch.toString().slice(6, 60)})`, async () => {
      const before = await digestNow();
      expect(await send(await structuredForm(patch))).toContain(`facts=${code}#facts`);
      expect(await digestNow()).toBe(before);
      expect(await factEditStore().listBySlug(SLUG)).toEqual([]);
      expect(auditRows).toEqual([]);
    });
  }
});
