import { beforeAll, describe, expect, it } from "vitest";
import { join } from "node:path";
import { BusinessFacts, type SitePage, type SitePlan } from "@/lib/schemas/site";
import { fakeModelProvider, loadFixture } from "@/lib/providers/models/fake";
import { setProviders } from "@/lib/providers";
import { renderSite } from "@/lib/render/html";
import { generateSite } from "@/lib/pipeline/run";
import { loadFixtureProof } from "@/lib/pipeline/fixture-proof";
import { gateRenderedSite } from "@/lib/pipeline/qa-rendered";
import { memoryCallTracking } from "@/lib/providers/db/call-tracking";
import { reformatLike, serveWithTrackingNumber, withTrackingNumber } from "./site";
import { COMMAND, GROWTH } from "./testing";

/**
 * Issue #11: a Command site shows the tracking number in the header, the
 * call links and the LocalBusiness schema; non-Command sites are unchanged;
 * the rendered QA gate still passes. Rendered from the roofing fixture with
 * the fake model, so nothing calls a model or Twilio.
 */

const ROOFING = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");
const SITE = "https://vandenberg-roofing.customerready.app";
const facts = () => BusinessFacts.parse(loadFixture(ROOFING, "facts.json"));
const TRACKING = "+16165550100";

let plan: SitePlan;
let pages: SitePage[];

beforeAll(async () => {
  setProviders({ models: fakeModelProvider(ROOFING), places: null as never, gbp: null as never, domains: null as never, email: null as never, outbound: null as never });
  const result = await generateSite(facts(), { proof: loadFixtureProof(ROOFING) });
  plan = result.plan;
  pages = result.pages;
});

const render = (path: string) => renderSite({ facts: facts(), plan, pages, activePath: path, siteUrl: SITE, proof: loadFixtureProof(ROOFING) });
const ownerPhone = () => facts().phone!;
const ownerTen = () => ownerPhone().replace(/\D/g, "").slice(-10);

function jsonLdTelephone(html: string): string | undefined {
  const m = /<script type="application\/ld\+json">(.*?)<\/script>/s.exec(html);
  return m ? (JSON.parse(m[1]!) as { telephone?: string }).telephone : undefined;
}

describe("withTrackingNumber", () => {
  it("keeps the site's format", () => {
    expect(reformatLike("(313) 884-0142", TRACKING)).toBe("(616) 555-0100");
    expect(reformatLike("313.884.0142", TRACKING)).toBe("616.555.0100");
    expect(reformatLike("+1 313 884 0142", TRACKING)).toBe("+1 616 555 0100");
    expect(reformatLike("884-0142", TRACKING)).toBeNull();
  });

  it("swaps the header, every call link, the call bar and the schema on every page; text links keep the owner's number", () => {
    expect(ownerPhone()).toBeTruthy();
    const shown = reformatLike(ownerPhone(), TRACKING)!;
    for (const p of pages) {
      const before = render(p.path);
      const after = withTrackingNumber(before, ownerPhone(), TRACKING);
      expect(after, p.path).not.toContain(`tel:+1${ownerTen()}`);
      expect(after, p.path).toContain(`<a class="hcall" href="tel:+16165550100">${shown}</a>`);
      expect(jsonLdTelephone(after), p.path).toBe(shown);
      if (before.includes('class="callbar"')) expect(after).toMatch(/class="callbar"><a href="tel:\+16165550100">/);
      const sms = before.match(/sms:\+1\d{10}/g) ?? [];
      for (const s of sms) expect(after).toContain(s);
    }
  });

  it("the rendered QA gate finds nothing new on the swapped pages", () => {
    const ctx = { siteUrl: SITE, pack: plan.pack, facts: facts() };
    const before = pages.map((p) => ({ path: p.path, html: render(p.path) }));
    const after = before.map((p) => ({ path: p.path, html: withTrackingNumber(p.html, ownerPhone(), TRACKING) }));
    const key = (f: { rule: string; where: string; severity: string }) => `${f.severity} ${f.rule} ${f.where}`;
    expect(gateRenderedSite(after, ctx).map(key)).toEqual(gateRenderedSite(before, ctx).map(key));
    expect(gateRenderedSite(after, ctx).filter((f) => f.severity === "blocker")).toEqual([]);
  });

  it("leaves the page alone with no usable number", () => {
    const html = render("/");
    expect(withTrackingNumber(html, null, TRACKING)).toBe(html);
    expect(withTrackingNumber(html, ownerPhone(), "6165550100")).toBe(html);
  });
});

describe("serveWithTrackingNumber", () => {
  async function deps(plan_: { state: string; tier: string }, live: boolean) {
    const store = memoryCallTracking();
    await store.saveNumber("vandenberg-roofing", {
      source: "site",
      e164: TRACKING,
      providerSid: `PN${"1".repeat(32)}`,
      providerAccount: `AC${"a".repeat(32)}`,
      forwardTo: `+1${ownerTen()}`,
      at: new Date("2026-11-10T15:00:00Z"),
    });
    return { live, store: () => store, subscription: async () => plan_ as never, ownerPhone: async () => ownerPhone() };
  }

  it("swaps for a Command tenant with the flag on", async () => {
    const html = render("/");
    const out = await serveWithTrackingNumber(html, "vandenberg-roofing", await deps(COMMAND, true));
    expect(out).toContain("tel:+16165550100");
  });

  it("a non-Command site is unchanged, byte for byte", async () => {
    const html = render("/");
    expect(await serveWithTrackingNumber(html, "vandenberg-roofing", await deps(GROWTH, true))).toBe(html);
  });

  it("with the flag off, every site is unchanged and the subscription is never read", async () => {
    const html = render("/");
    let reads = 0;
    const d = await deps(COMMAND, false);
    const out = await serveWithTrackingNumber(html, "vandenberg-roofing", { ...d, subscription: async () => { reads += 1; return COMMAND as never; } });
    expect(out).toBe(html);
    expect(reads).toBe(0);
  });

  it("a failed read serves the owner's own number", async () => {
    const html = render("/");
    const d = await deps(COMMAND, true);
    const out = await serveWithTrackingNumber(html, "vandenberg-roofing", { ...d, store: () => { throw new Error("down"); } });
    expect(out).toBe(html);
  });
});
