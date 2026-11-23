import { describe, expect, it } from "vitest";
import { LEAD_FORM_INERT_OPEN, LEAD_PATH, LEAD_TOKEN_FIELD } from "./contract";
import { liveLeadPage, serveWithLeadForm } from "./live-form";
import { emptySubscription } from "@/app/_lib/billing/store";
import { inMemoryLeadStore } from "./store";
import { leadFieldsFor } from "./fields";
import type { LeadEligibilityDeps } from "./eligibility";
import { issueLeadToken } from "./token";

const TOKEN = issueLeadToken("vandenberg-roofing", "k".repeat(40), new Date("2026-10-01T12:00:00Z"));

/**
 * ADR-0028 decision 2: the stored page always carries the form inert, and the
 * serve route turns it live with one sentinel substitution, per response.
 */

const page = (forms: number) =>
  `<!doctype html><html><body><main>${`${LEAD_FORM_INERT_OPEN}<label>Name<input name="name"></label></fieldset></form>`.repeat(forms)}</main></body></html>`;

describe("liveLeadPage", () => {
  it("the inert form has no action and a disabled fieldset", () => {
    expect(LEAD_FORM_INERT_OPEN).not.toContain("action=");
    expect(LEAD_FORM_INERT_OPEN).toContain("<fieldset disabled>");
  });

  it("swaps the sentinel for a live opening that posts to /_lead with this response's token", () => {
    const out = liveLeadPage(page(1), TOKEN);
    expect(out.live).toBe(true);
    expect(out.html).not.toContain(LEAD_FORM_INERT_OPEN);
    expect(out.html).toContain(`action="${LEAD_PATH}"`);
    expect(out.html).toContain(`name="${LEAD_TOKEN_FIELD}" value="${TOKEN}"`);
    expect(out.html).not.toContain("<fieldset disabled>");
  });

  it("swaps every form on the page (contact page and home close)", () => {
    const out = liveLeadPage(page(2), TOKEN);
    expect(out.html.split(`action="${LEAD_PATH}"`).length - 1).toBe(2);
  });

  it("a page with no form is untouched and not live, so it keeps form-action 'none'", () => {
    const html = "<!doctype html><html><body><p>No form</p></body></html>";
    expect(liveLeadPage(html, TOKEN)).toEqual({ html, live: false });
  });

  it("a token that could break out of the attribute is refused, and the page stays inert", () => {
    const out = liveLeadPage(page(1), '"><script>x</script>');
    expect(out.live).toBe(false);
    expect(out.html).toContain(LEAD_FORM_INERT_OPEN);
  });
});

/**
 * Issue #282: while the form is inert the estimate buttons call; when it goes
 * live they are the stored `/contact` links again, with no second deploy.
 */
const ON = {
  LEAD_FORM_ENABLED: "true",
  LEAD_FORM_SECRET: "k".repeat(40),
  NORTHLIGHT_SMTP_HOST: "smtp.gmail.com",
  NORTHLIGHT_SMTP_PORT: "465",
  NORTHLIGHT_SMTP_USER: "notices@customerready.app",
  NORTHLIGHT_SMTP_PASS: "app-password-here",
  NORTHLIGHT_SMTP_FROM: "notices@customerready.app",
};
const depsFor = (surface: "public" | "preview"): LeadEligibilityDeps => ({
  env: ON,
  captureLive: true,
  noticeReady: () => true,
  surface,
  subscription: async (slug) => ({ ...emptySubscription(slug), state: "active", live: true, ownerEmail: "o@example.com", publishedAt: "2026-09-30T00:00:00.000Z" }),
  tenant: async () => ({ status: "live", publishedAt: "2026-09-30T00:00:00.000Z" }),
  servedPack: async () => "trades_replacement",
  practiceArea: async () => undefined,
  fieldsFor: (pack, area) => leadFieldsFor(pack, area === undefined ? {} : { practiceArea: area }),
  store: () => inMemoryLeadStore(),
});
const CTA = (v: string) => `<a class="btn ${v} act-form" href="/contact"><span>Get My Estimate</span></a>`;
const CALLBAR = `<div class="callbar"><a href="tel:+13138840142">Call</a></div>`;
const home = (callbar = CALLBAR) =>
  `<main><div class="actions">${CTA("solid")}<a class="btn ghost act-call" href="tel:+13138840142"><span>Call (313) 884-0142</span></a></div><section>${CTA("solid")}</section>${callbar}</main>`;
const SLUG = "reds-roofing";

describe("serveWithLeadForm: the estimate button (issue #282)", () => {
  it("inert: every estimate button is a tel: link to the call bar's number, with the number in its aria-label", async () => {
    const out = await serveWithLeadForm(home(), SLUG, depsFor("preview"));
    expect(out.html).not.toContain('href="/contact"');
    expect(out.html.split('href="tel:+13138840142" aria-label="Call for My Estimate: (313) 884-0142"').length - 1).toBe(2);
    expect(out.html).toContain("<span>Call for My Estimate</span>");
    expect(out.html).not.toContain("tel:+1undefined");
    expect(out.html).not.toContain('href="tel:"');
  });

  it("inert on a page that also carries the form: the button calls and the form stays inert", async () => {
    const out = await serveWithLeadForm(`${home()}${LEAD_FORM_INERT_OPEN}</fieldset></form>`, SLUG, depsFor("preview"));
    expect(out.html).toContain("Call for My Estimate");
    expect(out.html).toContain(LEAD_FORM_INERT_OPEN);
  });

  it("live: the button is the stored /contact link, untouched", async () => {
    const stored = home();
    const out = await serveWithLeadForm(stored, SLUG, depsFor("public"));
    expect(out.html).toBe(stored);
    expect(out.html).toContain(CTA("solid"));
  });

  it("live, on the form page: the form goes live and the button stays /contact", async () => {
    const out = await serveWithLeadForm(`${home()}${LEAD_FORM_INERT_OPEN}</fieldset></form>`, SLUG, depsFor("public"));
    expect(out.html).toContain(CTA("solid"));
    expect(out.html).not.toContain("Call for My Estimate");
    expect(out.html).toContain(`action="${LEAD_PATH}"`);
  });

  it("a tenant with no phone keeps /contact and gets no tel: link", async () => {
    const stored = home("").replace(/<a class="btn ghost act-call"[^>]*>.*?<\/a>/, "");
    const out = await serveWithLeadForm(stored, SLUG, depsFor("preview"));
    expect(out.html).toBe(stored);
    expect(out.html).not.toContain("tel:");
  });

  it("a page with no estimate button and no form is unchanged and reads no eligibility", async () => {
    const html = "<p>About</p>";
    const d = { ...depsFor("preview"), subscription: async () => { throw new Error("must not read"); } };
    expect((await serveWithLeadForm(html, SLUG, d)).html).toBe(html);
  });
});
