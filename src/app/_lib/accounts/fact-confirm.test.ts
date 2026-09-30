import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BusinessFacts } from "@/lib/schemas/site";
import { SampleRecordRefusal } from "@/lib/schemas/sample";
import { factsDigest } from "@/app/_lib/sites/inputs";
import { filesAttestationStore, guardedAttestationStore, type AttestationStore } from "@/app/_lib/sites/attestations";
import type { ProspectRecord } from "@/app/_lib/sites/store";
import { checkoutAllowed, checkoutRefusal, confirmFacts, factRows, loadFactsGate, reportFacts, type FactsGateDeps } from "./fact-confirm";
import { FACT_CONFIRM_COPY_STATUS, FACTS_ATTEST_LABEL } from "./fact-confirm-copy";
import { FACT_CONFIRM_STEP_ENABLED } from "./fact-confirm-flag";

/**
 * The confirm step's gate and acts (L10-kk2), over the real files store in a
 * temp directory with the prospect and served-site reads injected. The
 * checkout rule under test: a plan opens only for a confirmation of the
 * facts the site states now, never while a report is open, never from a read
 * that failed, and never at all for another tenant's confirmation.
 */

const A = "alpha-roofing";
const B = "beta-plumbing";

const FACTS = BusinessFacts.parse({
  tenantId: "00000000-0000-4000-8000-000000000001",
  legalName: "Alpha Roofing LLC",
  displayName: "Alpha Roofing",
  phone: "(313) 555-0100",
  city: "Dearborn",
  hours: { sat: "09:00-12:00", mon: "08:00-17:00" },
  services: [{ name: "Roof repair", description: "Leaks and flashing." }, { name: "Gutters" }],
  licenses: [{ kind: "Residential builder", number: "2101000000" }],
  methodology: { name: "Dry Roof Check", steps: [{ title: "Look" }, { title: "Quote", text: "In writing." }, { title: "Fix" }] },
});

let dir: string;
let store: AttestationStore;
let prospects: Record<string, ProspectRecord>;
let served: Record<string, string | null | undefined>;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "nl-factgate-"));
  store = guardedAttestationStore(filesAttestationStore(dir));
  prospects = { [A]: { slug: A, facts: FACTS }, [B]: { slug: B, facts: { ...FACTS, tenantId: "00000000-0000-4000-8000-000000000002" } } };
  served = { [A]: factsDigest(FACTS), [B]: factsDigest(prospects[B]!.facts) };
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function deps(over: Partial<FactsGateDeps> = {}): FactsGateDeps {
  return {
    enabled: true,
    store,
    loadProspect: async (slug) => prospects[slug] ?? null,
    readServedSite: async (slug) => {
      const digest = served[slug];
      if (digest === undefined) return null;
      return { inputs: digest === null ? null : ({ factsSha256: digest } as never) };
    },
    now: () => new Date("2026-09-29T12:00:00.000Z"),
    ...over,
  };
}

const version = (slug: string) => factsDigest(prospects[slug]!.facts);

describe("the flag", () => {
  it("is on (sprint kk25, Brendan's approval), and never on while the copy is a placeholder", () => {
    expect(FACT_CONFIRM_STEP_ENABLED).toBe(true);
    expect(FACT_CONFIRM_COPY_STATUS).toBe("approved");
    expect(FACT_CONFIRM_STEP_ENABLED && FACT_CONFIRM_COPY_STATUS !== "approved").toBe(false);
  });

  it("on by default: the gate reads, and with no store it is unavailable, never off", async () => {
    expect(await loadFactsGate(A, { store: null })).toEqual({ kind: "unavailable", reason: "store_unavailable" });
  });

  it("off: the gate is `off` before any read, checkout is allowed, and neither act writes", async () => {
    const throwing: FactsGateDeps = {
      enabled: false,
      store: null,
      loadProspect: async () => {
        throw new Error("read with the flag off");
      },
      readServedSite: async () => {
        throw new Error("read with the flag off");
      },
    };
    const gate = await loadFactsGate(A, throwing);
    expect(gate).toEqual({ kind: "off" });
    expect(checkoutAllowed(gate)).toBe(true);
    expect(checkoutRefusal(gate)).toBeNull();
    expect(await confirmFacts(A, { factsVersion: version(A), attested: true, accountId: "acct_a" }, { ...deps(), enabled: false })).toEqual({ ok: false, error: "facts_unavailable" });
    expect(await reportFacts(A, { factsVersion: version(A), fields: ["phone"], note: "", accountId: "acct_a" }, { ...deps(), enabled: false })).toEqual({ ok: false, error: "facts_unavailable" });
    expect(await store.attestations.listBySlug(A)).toEqual([]);
    expect(await store.corrections.listBySlug(A)).toEqual([]);
  });
});

describe("what the owner is shown", () => {
  it("every stated fact, labeled, lists one line per item, hours Monday first", () => {
    const rows = factRows(FACTS);
    expect(rows.map((r) => r.key)).toEqual(["displayName", "legalName", "phone", "city", "hours", "services", "licenses", "methodology"]);
    const byKey = Object.fromEntries(rows.map((r) => [r.key, r]));
    expect(byKey.city).toMatchObject({ label: "Town or city", lines: ["Dearborn"] });
    expect(byKey.hours!.lines).toEqual(["Monday: 8 am to 5 pm", "Saturday: 9 am to noon"]);
    expect(byKey.services!.lines).toEqual(["Roof repair: Leaks and flashing.", "Gutters"]);
    expect(byKey.licenses!.lines).toEqual(["Residential builder: 2101000000"]);
    expect(byKey.methodology!.lines).toEqual(["Dry Roof Check", "1. Look", "2. Quote: In writing.", "3. Fix"]);
  });
});

describe("KK6-M1: a free offer and texting are confirmable facts", () => {
  it("an offer shows with its terms, texting shows only when true, and both are confirmed and pinned", async () => {
    const offered = BusinessFacts.parse({
      ...FACTS,
      freeOffers: [{ kind: "estimate", terms: "Within 20 miles of Dearborn." }, { kind: "inspection" }],
      acceptsTexts: true,
    });
    const byKey = Object.fromEntries(factRows(offered).map((r) => [r.key, r]));
    expect(byKey.freeOffers!.lines).toEqual(["Free estimate: Within 20 miles of Dearborn.", "Free inspection"]);
    expect(byKey.acceptsTexts!.lines).toHaveLength(1);
    expect(factRows({ ...offered, acceptsTexts: false }).map((r) => r.key)).not.toContain("acceptsTexts");

    prospects[A] = { slug: A, facts: offered };
    served[A] = version(A);
    await confirmFacts(A, { factsVersion: version(A), attested: true, accountId: "acct_a" }, deps());
    const fields = (await store.attestations.listBySlug(A)).map((r) => r.field);
    expect(fields).toEqual(expect.arrayContaining(["freeOffers", "acceptsTexts"]));
    // Changing an offer's terms is a new version the owner has not confirmed.
    prospects[A] = { slug: A, facts: { ...offered, freeOffers: [{ kind: "estimate", terms: "Anywhere." }] } };
    served[A] = version(A);
    expect((await loadFactsGate(A, deps())).kind).toBe("needs_confirmation");
  });
});

describe("the gate", () => {
  it("waits for a confirmation, showing the version the site was built from", async () => {
    const gate = await loadFactsGate(A, deps());
    expect(gate).toMatchObject({ kind: "needs_confirmation", factsVersion: version(A) });
    expect(checkoutRefusal(gate)).toBe("facts_unconfirmed");
  });

  it("is unavailable, and refuses checkout, whenever it cannot show what the site states", async () => {
    const cases: Array<[string, FactsGateDeps, string]> = [
      ["no record", deps({ loadProspect: async () => null }), "no_facts"],
      ["no store (postgres before the provider tables)", deps({ store: null }), "store_unavailable"],
      ["a record read that throws", deps({ loadProspect: async () => Promise.reject(new Error("down")) }), "read_failed"],
      ["a served read that throws", deps({ readServedSite: async () => Promise.reject(new Error("down")) }), "read_failed"],
      ["no built site", deps({ readServedSite: async () => null }), "no_site"],
      ["a site stored without inputs", deps({ readServedSite: async () => ({ inputs: null }) }), "site_without_inputs"],
      ["a site built from other facts", deps({ readServedSite: async () => ({ inputs: { factsSha256: "f".repeat(64) } as never }) }), "site_out_of_date"],
    ];
    for (const [what, d, reason] of cases) {
      const gate = await loadFactsGate(A, d);
      expect(gate, what).toEqual({ kind: "unavailable", reason });
      expect(checkoutRefusal(gate), what).toBe("facts_unavailable");
      expect(await confirmFacts(A, { factsVersion: version(A), attested: true, accountId: "acct_a" }, d), what).toEqual({ ok: false, error: "facts_unavailable" });
    }
    expect(await store.attestations.listBySlug(A)).toEqual([]);
  });

  it("a store whose ledger cannot be read is unavailable, never confirmed", async () => {
    const broken: AttestationStore = {
      ...store,
      attestations: { ...store.attestations, listBySlug: async () => Promise.reject(new Error("corrupt")) },
    };
    await confirmFacts(A, { factsVersion: version(A), attested: true, accountId: "acct_a" }, deps());
    expect(await loadFactsGate(A, deps({ store: broken }))).toEqual({ kind: "unavailable", reason: "read_failed" });
  });
});

describe("confirm", () => {
  it("writes a confirmation naming the account, the version and the ticked words, and then a plan may be chosen", async () => {
    expect(await confirmFacts(A, { factsVersion: version(A), attested: true, accountId: "acct_a" }, deps())).toEqual({ ok: true });
    const rows = await store.attestations.listBySlug(A);
    expect(rows.map((r) => r.field)).toEqual(factRows(FACTS).map((r) => r.key));
    for (const row of rows) expect(row).toMatchObject({ actor: "acct_a", factsVersion: version(A), attestationWording: FACTS_ATTEST_LABEL, createdAt: "2026-09-29T12:00:00.000Z" });
    const gate = await loadFactsGate(A, deps());
    expect(gate).toMatchObject({ kind: "confirmed", confirmedAt: "2026-09-29T12:00:00.000Z" });
    expect(checkoutAllowed(gate)).toBe(true);
    // Idempotent: confirming the same version again writes nothing more.
    expect(await confirmFacts(A, { factsVersion: version(A), attested: true, accountId: "acct_a" }, deps())).toEqual({ ok: true });
    expect(await store.attestations.listBySlug(A)).toHaveLength(rows.length);
  });

  it("refuses an unticked box and a version the page no longer shows, and writes nothing", async () => {
    expect(await confirmFacts(A, { factsVersion: version(A), attested: false, accountId: "acct_a" }, deps())).toEqual({ ok: false, error: "facts_not_attested" });
    expect(await confirmFacts(A, { factsVersion: "0".repeat(64), attested: true, accountId: "acct_a" }, deps())).toEqual({ ok: false, error: "facts_changed" });
    expect(await confirmFacts(A, { factsVersion: "", attested: true, accountId: "acct_a" }, deps())).toEqual({ ok: false, error: "facts_changed" });
    expect(await store.attestations.listBySlug(A)).toEqual([]);
  });

  it("a confirmation stops counting when the facts change: the owner confirms the new version", async () => {
    await confirmFacts(A, { factsVersion: version(A), attested: true, accountId: "acct_a" }, deps());
    prospects[A] = { slug: A, facts: { ...FACTS, phone: "(313) 555-0199" } };
    served[A] = version(A);
    expect(await loadFactsGate(A, deps())).toMatchObject({ kind: "needs_confirmation", factsVersion: version(A) });
  });

  it("tenant isolation: one tenant's confirmation opens no plan for another with the same facts", async () => {
    prospects[B] = { slug: B, facts: FACTS };
    served[B] = factsDigest(FACTS);
    await confirmFacts(A, { factsVersion: version(A), attested: true, accountId: "acct_a" }, deps());
    expect((await loadFactsGate(A, deps())).kind).toBe("confirmed");
    expect((await loadFactsGate(B, deps())).kind).toBe("needs_confirmation");
  });

  it("refuses a sample before any read (SG1)", async () => {
    await expect(confirmFacts("quarrenby-marine", { factsVersion: version(A), attested: true, accountId: "acct_a" }, deps())).rejects.toBeInstanceOf(SampleRecordRefusal);
    await expect(reportFacts("quarrenby-marine", { factsVersion: version(A), fields: ["phone"], note: "", accountId: "acct_a" }, deps())).rejects.toBeInstanceOf(SampleRecordRefusal);
    prospects[A] = { slug: A, facts: { ...FACTS, sample: true } };
    served[A] = version(A);
    await expect(confirmFacts(A, { factsVersion: version(A), attested: true, accountId: "acct_a" }, deps())).rejects.toBeInstanceOf(SampleRecordRefusal);
  });
});

describe("report", () => {
  it("records which facts and the cleaned note, holds checkout, and refuses a confirmation while held", async () => {
    const result = await reportFacts(A, { factsVersion: version(A), fields: ["phone", "hours", "phone"], note: "  Our number is 555-0199.\r\nClosed Saturdays.\u0007 ", accountId: "acct_a" }, deps());
    expect(result).toEqual({ ok: true });
    const [row] = await store.corrections.listBySlug(A);
    expect(row).toMatchObject({ fields: ["phone", "hours"], note: "Our number is 555-0199.\nClosed Saturdays.", reportedBy: "acct_a", factsVersion: version(A), resolvedAt: null });
    const gate = await loadFactsGate(A, deps());
    expect(gate).toMatchObject({ kind: "held" });
    expect(checkoutRefusal(gate)).toBe("facts_held");
    expect(await confirmFacts(A, { factsVersion: version(A), attested: true, accountId: "acct_a" }, deps())).toEqual({ ok: false, error: "facts_held" });
    expect(await store.attestations.listBySlug(A)).toEqual([]);
  });

  it("a held tenant opens again only through the operator, and the owner confirms after", async () => {
    await reportFacts(A, { factsVersion: version(A), fields: ["phone"], note: "", accountId: "acct_a" }, deps());
    const [row] = await store.corrections.listBySlug(A);
    await store.corrections.resolve(A, row!.id, { resolvedBy: "Brendan North", resolvedAt: "2026-09-29T13:00:00.000Z", resolution: "no_change_needed" });
    expect((await loadFactsGate(A, deps())).kind).toBe("needs_confirmation");
    await confirmFacts(A, { factsVersion: version(A), attested: true, accountId: "acct_a" }, deps());
    expect((await loadFactsGate(A, deps())).kind).toBe("confirmed");
  });

  it("refuses a fact the step did not show, an empty report, and an over-long note", async () => {
    const base = { factsVersion: version(A), accountId: "acct_a" };
    expect(await reportFacts(A, { ...base, fields: ["warranty"], note: "" }, deps())).toEqual({ ok: false, error: "facts_report_invalid" });
    expect(await reportFacts(A, { ...base, fields: ["rating"], note: "" }, deps())).toEqual({ ok: false, error: "facts_report_invalid" });
    expect(await reportFacts(A, { ...base, fields: [], note: " \n " }, deps())).toEqual({ ok: false, error: "facts_report_empty" });
    expect(await reportFacts(A, { ...base, fields: [], note: "x".repeat(1001) }, deps())).toEqual({ ok: false, error: "facts_report_invalid" });
    expect(await reportFacts(A, { ...base, factsVersion: "0".repeat(64), fields: ["phone"], note: "" }, deps())).toEqual({ ok: false, error: "facts_changed" });
    expect(await store.corrections.listBySlug(A)).toEqual([]);
  });

  it("tenant isolation: one tenant's report holds no other tenant", async () => {
    await reportFacts(A, { factsVersion: version(A), fields: ["phone"], note: "", accountId: "acct_a" }, deps());
    expect((await loadFactsGate(A, deps())).kind).toBe("held");
    expect((await loadFactsGate(B, deps())).kind).toBe("needs_confirmation");
  });
});
