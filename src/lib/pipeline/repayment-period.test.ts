import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BusinessFacts, SitePage } from "@/lib/schemas/site";
import { fakeModelProvider, loadFixture } from "@/lib/providers/models/fake";
import { setProviders } from "@/lib/providers";
import { generateSite } from "./run";
import { loadFixtureProof } from "./fixture-proof";
import { dropRepaymentPeriods } from "./repayment-period";
import { blockedSentences } from "./blocked-sentences";

/**
 * #520 v4 run (2026-12-08, row 20f88e03): the model wrote "up to 84 months"
 * from the record into a financing section, and the gate blocked it twice
 * (INV-9 unsupported-offer, "APR, up to 84 months" and "84 months"), since no
 * payment schedule is on record. Replayed with the fake model, no paid call.
 */
const ROOFING = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");
const V4_SENTENCE = "Financing through a third party lender at 9.99% APR, up to 84 months, no money down.";

type Section = { kind: string; body?: string; bullets: string[]; items: { title?: string; text?: string; honest?: boolean }[] };

function fixtureWith(edit: (home: { sections: Section[] }) => void): string {
  const dir = mkdtempSync(join(tmpdir(), "cr-520-v4-"));
  cpSync(ROOFING, dir, { recursive: true });
  const path = join(dir, "pages", "home.json");
  const page = JSON.parse(readFileSync(path, "utf8"));
  edit(page);
  writeFileSync(path, JSON.stringify(page));
  return dir;
}
const fin = (home: { sections: Section[] }) => home.sections.find((s) => s.kind === "financing")!;
const faq = (home: { sections: Section[] }) => home.sections.find((s) => s.kind === "faq")!;
const v4Fixture = () => fixtureWith((home) => { fin(home).body = `${fin(home).body} ${V4_SENTENCE}`; });
const blockers = (r: { qa: { findings: { severity: string }[] } }) => r.qa.findings.filter((f) => f.severity === "blocker");
const build = (record: BusinessFacts) => generateSite(record, { proof: loadFixtureProof(ROOFING), surface: "preview" });

function configure(dir: string) {
  setProviders({ models: fakeModelProvider(dir), places: null as never, gbp: null as never, domains: null as never, email: null as never, outbound: null as never });
}

const facts = (financing?: string) =>
  BusinessFacts.parse({ ...(loadFixture(ROOFING, "facts.json") as object), ...(financing ? { financing } : {}) });

describe("#520 v4: a repayment period with no schedule on record stays out of model copy", () => {
  it("a build from the v4 output passes the gate, without the period", async () => {
    configure(v4Fixture());
    const result = await build(facts());
    expect(blockers(result)).toEqual([]);
    expect(JSON.stringify(result.pages)).not.toContain("84 months");
    const section = result.pages.find((p) => p.path === "/")!.sections.find((s) => s.kind === "financing")!;
    expect(section.body).toContain("9.99% APR, no money down.");
    expect(result.qa.findings.some((f) => f.rule === "financing period-dropped" && f.severity === "warning")).toBe(true);
  });

  // Sentry's FAIL on 279610c: each of these must still block, or keep the true copy, as on main.
  it("never cuts a promotional offer: the 12-month limit stays and the gate judges it", async () => {
    configure(fixtureWith((home) => { fin(home).bullets = ["0% APR", "For 12 months", "Then 29.99% APR"]; }));
    const result = await build(facts("0% APR for 12 months, then 29.99% APR, up to 84 months"));
    expect(JSON.stringify(result.pages)).toContain("For 12 months");
    expect(result.qa.findings.some((f) => f.rule === "financing period-dropped")).toBe(false);
  });
  it("never leaves an FAQ answer empty: the answer stays and the gate blocks", async () => {
    configure(fixtureWith((home) => { faq(home).items.push({ title: "How long can I take to pay?", text: "Up to 84 months.", honest: false }); }));
    const result = await build(facts());
    const item = result.pages.find((p) => p.path === "/")!.sections.find((s) => s.kind === "faq")!.items.find((i) => i.title === "How long can I take to pay?");
    expect(item?.text).toBe("Up to 84 months.");
    expect(blockers(result).length).toBeGreaterThan(0);
  });
  it("keeps a true warranty answer when the financing record also names 12 months", async () => {
    const warranty = "Our workmanship warranty runs for 12 months.";
    configure(fixtureWith((home) => { faq(home).items.push({ title: "Is the work guaranteed?", text: warranty, honest: false }); }));
    const result = await build(facts("Third party financing, 9.99% APR for 12 months, up to 84 months, no money down"));
    expect(JSON.stringify(result.pages)).toContain(warranty);
  });
});

describe("dropRepaymentPeriods", () => {
  const page = (body: string, bullets: string[] = []): SitePage =>
    SitePage.parse({ path: "/", title: "T", metaDescription: "A plain local page used in this test of the period drop.", sections: [{ kind: "financing", heading: "H", body, bullets }] });

  it("drops only the sentence and bullet that state the period", () => {
    const out = dropRepaymentPeriods([page(`We offer 9.99% APR. ${V4_SENTENCE}`, ["Up to 84 months to pay", "No money down"])], facts());
    expect(out.pages[0]!.sections[0]!.body).toBe("We offer 9.99% APR. Financing through a third party lender at 9.99% APR, no money down.");
    expect(out.pages[0]!.sections[0]!.bullets).toEqual(["No money down"]);
    expect(out.dropped.map((d) => d.to)).toEqual(["Financing through a third party lender at 9.99% APR, no money down.", null]);
  });
  it("keeps the APR and down payment around the cut phrase", () => {
    const out = dropRepaymentPeriods([page("Rates are 9.99% APR with up to 84 months and no money down.")], facts());
    expect(out.pages[0]!.sections[0]!.body).toBe("Rates are 9.99% APR and no money down.");
  });
  it("never empties a body or the only list entry", () => {
    const out = dropRepaymentPeriods([page("Up to 84 months.", ["Up to 84 months to pay"])], facts());
    expect(out.pages[0]!.sections[0]!.body).toBe("Up to 84 months.");
    expect(out.pages[0]!.sections[0]!.bullets).toEqual(["Up to 84 months to pay"]);
    expect(out.dropped).toEqual([]);
  });
  // Sentry's FAIL on 24e3791: a cut inside these would publish a broken sentence or a new offer.
  it.each([
    "No payments for up to 12 months.",
    "Pay it off in up to 84 months.",
    "You can take up to 84 months to pay.",
    "Spread the payments across up to 84 months.",
    "Loan terms run up to 84 months.",
    "Choose a term of up to 84 months.",
  ])("keeps %s unchanged for the gate", (sentence) => {
    const body = `We offer 9.99% APR. ${sentence}`;
    const out = dropRepaymentPeriods([page(body)], facts());
    expect(out.pages[0]!.sections[0]!.body).toBe(body);
    expect(out.dropped).toEqual([]);
  });
  it("leaves non-credit copy outside financing sections alone", () => {
    const p = SitePage.parse({ path: "/", title: "T", metaDescription: "A plain local page used in this test of the period drop.", sections: [{ kind: "faq", heading: "H", body: "Most jobs are planned up to 12 months ahead." }] });
    expect(dropRepaymentPeriods([p], facts("Third party financing, 9.99% APR, up to 12 months, no money down")).dropped).toEqual([]);
  });
  it("touches nothing when the record states the payment schedule", () => {
    const record = facts("9.99% APR, 84 monthly payments of $16.89 per $1,000 borrowed, no money down");
    const out = dropRepaymentPeriods([page(V4_SENTENCE)], record);
    expect(out.dropped).toEqual([]);
  });
  it("touches nothing when the record has no period", () => {
    expect(dropRepaymentPeriods([page(V4_SENTENCE)], facts("Third party financing, 9.99% APR")).dropped).toEqual([]);
  });
});

describe("blockedSentences", () => {
  it("keeps the cited sentence, masks contact details, and caps the size", () => {
    const pages = [
      SitePage.parse({
        path: "/x",
        title: "T",
        metaDescription: "A plain local page used in this test of the period drop.",
        sections: [{ kind: "hero", heading: "H" }, { kind: "financing", heading: "H", body: `Call (989) 555-0142 or a@b.com. ${V4_SENTENCE} Call a@b.com about 84 months.` }],
      }),
    ];
    const out = blockedSentences(pages, [
      { rule: "INV-9 unsupported-offer", where: "/x section[1] (financing)", detail: 'States "84 months" (financing_terms) with no fact behind it.', severity: "blocker" },
      { rule: "other", where: "/x", detail: "", severity: "warning" },
    ]);
    expect(out).toEqual([
      { rule: "INV-9 unsupported-offer", where: "/x section[1] (financing)", sentences: [V4_SENTENCE, "Call [email] about 84 months."] },
    ]);
  });
});
