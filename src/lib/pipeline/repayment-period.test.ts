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

function v4Fixture(): string {
  const dir = mkdtempSync(join(tmpdir(), "cr-520-v4-"));
  cpSync(ROOFING, dir, { recursive: true });
  const path = join(dir, "pages", "home.json");
  const page = JSON.parse(readFileSync(path, "utf8"));
  const fin = page.sections.find((s: { kind: string }) => s.kind === "financing");
  fin.body = `${fin.body} ${V4_SENTENCE}`;
  writeFileSync(path, JSON.stringify(page));
  return dir;
}

function configure(dir: string) {
  setProviders({ models: fakeModelProvider(dir), places: null as never, gbp: null as never, domains: null as never, email: null as never, outbound: null as never });
}

const facts = (financing?: string) =>
  BusinessFacts.parse({ ...(loadFixture(ROOFING, "facts.json") as object), ...(financing ? { financing } : {}) });

describe("#520 v4: a repayment period with no schedule on record stays out of model copy", () => {
  it("a build from the v4 output passes the gate, without the period", async () => {
    configure(v4Fixture());
    const result = await generateSite(facts(), { proof: loadFixtureProof(ROOFING), surface: "preview" });
    expect(result.qa.findings.filter((f) => f.severity === "blocker")).toEqual([]);
    expect(JSON.stringify(result.pages)).not.toContain("84 months");
    const fin = result.pages.find((p) => p.path === "/")!.sections.find((s) => s.kind === "financing")!;
    expect(fin.body).toMatch(/\d/);
  });
});

describe("dropRepaymentPeriods", () => {
  const page = (body: string, bullets: string[] = []): SitePage =>
    SitePage.parse({ path: "/", title: "T", metaDescription: "A plain local page used in this test of the period drop.", sections: [{ kind: "financing", heading: "H", body, bullets }] });

  it("drops only the sentence and bullet that state the period", () => {
    const out = dropRepaymentPeriods([page(`We offer 9.99% APR. ${V4_SENTENCE}`, ["Up to 84 months to pay", "No money down"])], facts());
    expect(out.pages[0]!.sections[0]!.body).toBe("We offer 9.99% APR.");
    expect(out.pages[0]!.sections[0]!.bullets).toEqual(["No money down"]);
    expect(out.dropped).toEqual([{ path: "/", kind: "financing" }]);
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
