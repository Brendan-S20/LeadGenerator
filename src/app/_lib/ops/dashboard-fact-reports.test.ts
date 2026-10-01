import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NeedsAttention } from "@/app/control/ops/_components/dashboard-sections";
import { filesAttestationStore, guardedAttestationStore, type AttestationStore, type FactCorrectionRecord } from "@/app/_lib/sites/attestations";
import { collectDashboard, openForLabel, type DashboardDeps } from "./dashboard";
import { makeOpsFixture, writeProspect, type OpsFixture } from "./testing";

/**
 * L10-kk2 on the back house: every open owner report that a fact is wrong
 * lists under Needs attention, one row per report, with the facts named, the
 * owner's note (credential-bearing links cut to their origin), and the
 * command that resolves it as text. A resolved report does not list. A
 * tenant whose reports could not be read is named in the group's problem,
 * never read as clean. Postgres before the provider tables: not modeled. The
 * group renders with no form (INV-28 clause 5).
 */

let fixture: OpsFixture;
let dir: string;
let store: AttestationStore;

beforeEach(async () => {
  fixture = makeOpsFixture();
  dir = mkdtempSync(join(tmpdir(), "nl-dash-facts-"));
  store = guardedAttestationStore(filesAttestationStore(dir));
  await writeProspect(fixture.roots, "alpha-roofing");
  await writeProspect(fixture.roots, "beta-plumbing");
});
afterEach(() => {
  fixture.cleanup();
  rmSync(dir, { recursive: true, force: true });
});

function deps(factCorrectionsFor: DashboardDeps["factCorrectionsFor"]): DashboardDeps {
  return {
    backend: "files",
    stockLibrary: () => Promise.resolve({ state: "files", providerLink: { label: "Pexels", url: "https://pexels.com" } }),
    uploads: () => Promise.resolve({ state: "not_wired" }),
    siteActionsFor: () => Promise.resolve([]),
    now: () => new Date("2026-09-29T18:00:00.000Z"),
    factCorrectionsFor,
  };
}

async function report(slug: string, note: string, reportedAt = "2026-09-29T12:00:00.000Z"): Promise<FactCorrectionRecord> {
  return store.corrections.insert(slug, { factsVersion: "a".repeat(64), fields: ["phone", "hours"], note, reportedBy: "acct_x", reportedAt });
}

describe("needs attention: owner fact reports", () => {
  it("lists each open report with its facts and note, redacts a live link, and counts it in the total", async () => {
    const open = await report("alpha-roofing", "Our number changed. See https://app.example/u/secret-token?x=1 for it.");
    const done = await report("beta-plumbing", "Wrong hours.", "2026-09-29T11:00:00.000Z");
    await store.corrections.resolve("beta-plumbing", done.id, { resolvedBy: "Brendan", resolvedAt: "2026-09-29T13:00:00.000Z", resolution: "facts_updated" });

    const view = await collectDashboard(fixture.roots, deps((slug) => store.corrections.listBySlug(slug)));
    const group = view.needsAttention.factCorrections!;
    expect(group.modeled).toBe(true);
    expect(group.rows).toHaveLength(1);
    const [row] = group.rows;
    expect(row!.slug).toBe("alpha-roofing");
    expect(row!.secondary).toContain(`Owner report ${open.id}, wrong: phone, hours`);
    expect(row!.secondary).toContain("Checkout is held");
    expect(row!.secondary).not.toContain("secret-token");
    expect(row!.secondary).toContain("https://app.example/u/[redacted");
    expect(row!.cli).toContain(`npm run facts:corrections -- resolve alpha-roofing ${open.id} --outcome facts_updated|no_change_needed --operator "First Last"`);
    expect(row!.at).toBe("2026-09-29T12:00:00.000Z");
    // kk27: the tenant slug in the row itself, and how long the report has held checkout.
    expect(row!.primary).toContain("alpha-roofing");
    expect(row!.openFor).toBe("open 6 hours");

    const without = await collectDashboard(fixture.roots, deps(async () => []));
    expect(view.needsAttention.total).toBe(without.needsAttention.total + 1);

    const html = renderToStaticMarkup(createElement(NeedsAttention, { view }));
    expect(html).toContain("Owner fact reports");
    expect(html).toContain(open.id);
    expect(html).toContain("open 6 hours");
    expect(html).toContain("npm run facts:corrections -- resolve alpha-roofing");
    expect(html).toContain("<span class=\"ops-attn-count hot\">(1)</span>");
    expect(html).not.toMatch(/<form|<button|<textarea/);
  });

  it("names a tenant whose reports could not be read, and never reads it as clean", async () => {
    await report("alpha-roofing", "x");
    const view = await collectDashboard(
      fixture.roots,
      deps(async (slug) => {
        if (slug === "beta-plumbing") throw new Error("corrupt");
        return store.corrections.listBySlug(slug);
      }),
    );
    const group = view.needsAttention.factCorrections!;
    expect(group.rows).toHaveLength(1);
    expect(group.problem).toContain("beta-plumbing");
    expect(group.problem).toContain("cannot be ruled out");
  });

  it("is not modeled where the backend has no store for it", async () => {
    const view = await collectDashboard(fixture.roots, deps(null));
    expect(view.needsAttention.factCorrections).toEqual({ modeled: false, rows: [] });
  });
});

describe("how long a report has been open (kk27)", () => {
  const at = "2026-09-29T12:00:00.000Z";
  const plus = (ms: number) => new Date(Date.parse(at) + ms);
  const H = 3_600_000;
  it("reads in hours under two days, then in days", () => {
    expect(openForLabel(at, plus(-5 * 60_000))).toBe("open under an hour");
    expect(openForLabel(at, plus(30 * 60_000))).toBe("open under an hour");
    expect(openForLabel(at, plus(H))).toBe("open 1 hour");
    expect(openForLabel(at, plus(47 * H))).toBe("open 47 hours");
    expect(openForLabel(at, plus(49 * H))).toBe("open 2 days");
    expect(openForLabel(at, plus(73 * H))).toBe("open 3 days");
  });
  it("an unreadable time reads as unknown, never as fresh", () => {
    expect(openForLabel("not a time", plus(H))).toBe("open for an unknown time");
  });
});
