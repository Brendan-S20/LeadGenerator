import { describe, expect, it } from "vitest";
import { BusinessFacts } from "@/lib/schemas/site";
import { LEAD_CONSENT_ATTR, LEAD_FIELD_SPECS, LEAD_FORM_INERT_OPEN, LEAD_HONEYPOT_FIELD, LEAD_PATH, LEAD_TOKEN_FIELD, liveLeadFormOpen, type LeadFieldKey } from "@/lib/schemas/lead";
import type { PackId } from "@/lib/industry/packs";
import { gateRenderedSite, type RenderedGateContext } from "./qa-rendered";

/**
 * ADR-0028 on the served bytes. The renderer does not draw the form yet, so
 * these pages are planted by hand to the markup contract in
 * `src/lib/schemas/lead.ts`. The rule is active only when a page draws a
 * form: then it must be the pack's one form, in its placement, inert when
 * stored, with exactly the pack's fields, the honeypot, the token and the
 * consent line directly above the button. Any other form is refused.
 */

const facts = (extra: Record<string, unknown> = {}) =>
  BusinessFacts.parse({ tenantId: "00000000-0000-4000-8000-0000000000d2", legalName: "Test Co LLC", displayName: "Test Co", ...extra });

const field = (key: LeadFieldKey, over: { label?: string; required?: boolean; maxLength?: number; control?: string } = {}) => {
  const spec = LEAD_FIELD_SPECS[key];
  const label = over.label ?? `${spec.labelStem}${spec.required ? "" : " (optional)"}`;
  const required = (over.required ?? spec.required) ? " required" : "";
  const max = over.maxLength ?? spec.maxLength;
  const control = over.control ?? spec.control;
  const input =
    control === "textarea"
      ? `<textarea id="lf-${key}" name="${key}" maxlength="${max}"${required}></textarea>`
      : `<input id="lf-${key}" name="${key}" type="${control}" maxlength="${max}"${required}>`;
  return `<label for="lf-${key}">${label}</label>${input}`;
};

const BASE: LeadFieldKey[] = ["name", "phone", "email", "message"];

interface Plant {
  keys?: LeadFieldKey[];
  fieldsHtml?: string;
  /** Replaces the opening: the stored sentinel by default. */
  open?: string;
  honeypot?: string;
  consent?: string;
  button?: string;
}

const TOKEN = `${"1".repeat(13)}.${"a".repeat(43)}`;

const form = (p: Plant = {}) => {
  const fields = p.fieldsHtml ?? (p.keys ?? [...BASE, "town_or_zip"]).map((k) => field(k)).join("");
  const honeypot = p.honeypot ?? `<div class="hp" aria-hidden="true"><input name="${LEAD_HONEYPOT_FIELD}" tabindex="-1" autocomplete="off"></div>`;
  const consent = p.consent ?? `<p class="lead-consent" ${LEAD_CONSENT_ATTR}>Consent line.</p>`;
  const button = p.button ?? `<button type="submit">Send Request</button>`;
  return `${p.open ?? LEAD_FORM_INERT_OPEN}${fields}${honeypot}${consent}${button}</fieldset></form>`;
};

const pageWith = (path: string, sections: string) =>
  `<!doctype html><html><head><title>t</title></head><body><main>${sections}</main></body></html>`.replace("<main>", `<main data-path="${path}">`);

const contact = (formHtml: string) => ({ path: "/contact", html: pageWith("/contact", `<section id="contact" class="band k-contact"><div class="wrap">${formHtml}</div></section>`) });
const homeClose = (formHtml: string) => ({
  path: "/",
  html: pageWith("/", `<section class="hero stacked"><h1>Roofs</h1></section><section id="faq" class="band k-faq"></section><section id="cta" class="band k-cta final"><div class="wrap">${formHtml}</div></section>`),
});

const ctxFor = (pack: PackId, f: BusinessFacts = facts(), extra: Partial<RenderedGateContext> = {}): RenderedGateContext => ({ siteUrl: "https://test.example", pack, facts: f, ...extra });
const lf = (pages: Array<{ path: string; html: string }>, ctx: RenderedGateContext) =>
  gateRenderedSite(pages, ctx).filter((x) => x.rule.startsWith("ADR-0028"));
const rules = (pages: Array<{ path: string; html: string }>, ctx: RenderedGateContext) => lf(pages, ctx).map((x) => x.rule);

describe("rendered gate: the lead form (ADR-0028)", () => {
  it("passes the pack's own form, stored inert, on the contact page and the home close", () => {
    expect(lf([contact(form()), homeClose(form())], ctxFor("trades_replacement"))).toEqual([]);
    expect(lf([contact(form({ keys: [...BASE, "vehicle"] }))], ctxFor("auto_marine"))).toEqual([]);
    expect(lf([contact(form({ keys: [...BASE] }))], ctxFor("showroom_retail"))).toEqual([]);
  });

  it("passes the live form only when the gate is told the response is live, posting to /_lead on the same host", () => {
    const live = form({ open: liveLeadFormOpen(TOKEN) });
    expect(lf([contact(live)], ctxFor("trades_replacement", facts(), { leadFormState: "live" }))).toEqual([]);
    // A stored page never carries the live opening, an action, a token or an enabled fieldset.
    expect(rules([contact(live)], ctxFor("trades_replacement"))).toEqual(expect.arrayContaining(["ADR-0028 form-action", "ADR-0028 form-token"]));
    expect(rules([contact(form({ open: LEAD_FORM_INERT_OPEN.replace("<fieldset disabled>", "<fieldset>") }))], ctxFor("trades_replacement"))).toContain("ADR-0028 form-action");
    expect(rules([contact(form({ open: LEAD_FORM_INERT_OPEN.replace('method="post"', 'method="post" action="/_lead"') }))], ctxFor("trades_replacement"))).toContain("ADR-0028 form-action");
    // The inert form left as stored is not live on a live response.
    expect(rules([contact(form())], ctxFor("trades_replacement", facts(), { leadFormState: "live" }))).toEqual(expect.arrayContaining(["ADR-0028 form-action", "ADR-0028 form-token"]));
    // Live, it posts nowhere else, and only by post.
    for (const action of ["https://evil.example/_lead", "//evil.example/_lead", "/_leads", "/contact", "mailto:x@example.com"]) {
      const open = liveLeadFormOpen(TOKEN).replace(`action="${LEAD_PATH}"`, `action="${action}"`);
      expect(rules([contact(form({ open }))], ctxFor("trades_replacement", facts(), { leadFormState: "live" })), action).toContain("ADR-0028 form-action");
    }
    const absolute = liveLeadFormOpen(TOKEN).replace(`action="${LEAD_PATH}"`, `action="https://test.example${LEAD_PATH}"`);
    expect(lf([contact(form({ open: absolute }))], ctxFor("trades_replacement", facts(), { leadFormState: "live" }))).toEqual([]);
    const get = liveLeadFormOpen(TOKEN).replace('method="post"', 'method="get"');
    expect(rules([contact(form({ open: get }))], ctxFor("trades_replacement", facts(), { leadFormState: "live" }))).toContain("ADR-0028 form-action");
    const noToken = liveLeadFormOpen(TOKEN).replace(/<input type="hidden"[^>]*>/, "");
    expect(rules([contact(form({ open: noToken }))], ctxFor("trades_replacement", facts(), { leadFormState: "live" }))).toContain("ADR-0028 form-token");
  });

  it("LF4: refuses any form on a medical_dental page, and on a held or unknown professional area", () => {
    expect(rules([contact(form({ keys: [...BASE] }))], ctxFor("medical_dental"))).toEqual(["ADR-0028 form-not-allowed"]);
    expect(rules([contact(form({ keys: [...BASE] }))], ctxFor("professional_b2b", facts({ practiceArea: "law" })))).toEqual(["ADR-0028 form-not-allowed"]);
    expect(rules([contact(form({ keys: [...BASE] }))], ctxFor("professional_b2b"))).toEqual(["ADR-0028 form-not-allowed"]);
    expect(lf([contact(form({ keys: [...BASE] }))], ctxFor("professional_b2b", facts({ practiceArea: "bookkeeping" })))).toEqual([]);
  });

  it("refuses any form that is not the lead form, and any form when the gate is given no pack", () => {
    expect(rules([contact(`<form action="/search"><input name="q"></form>`)], ctxFor("trades_replacement"))).toContain("ADR-0028 form-not-allowed");
    expect(rules([contact(`<form method="post"><input name="${LEAD_TOKEN_FIELD}" type="hidden"></form>`)], ctxFor("trades_replacement"))).toContain("ADR-0028 form-not-allowed");
    expect(rules([contact(form())], { siteUrl: "https://test.example" })).toContain("ADR-0028 form-not-allowed");
  });

  it("ll4 item 4: trades_emergency carries the form in the home close too", () => {
    expect(lf([homeClose(form())], ctxFor("trades_emergency"))).toEqual([]);
  });

  it("a site with no contact page carries it in the home page's contact band; a site with one does not", () => {
    const homeContact = { path: "/", html: pageWith("/", `<section class="hero stacked"><h1>Roofs</h1></section><section id="contact" class="band k-contact"><div class="wrap">${form()}</div></section>`) };
    expect(lf([homeContact], ctxFor("trades_replacement"))).toEqual([]);
    expect(rules([homeContact, contact("")], ctxFor("trades_replacement"))).toEqual(["ADR-0028 form-placement"]);
  });

  it("refuses the form outside its placement: on a service page, or mid-page on the home page", () => {
    expect(rules([{ path: "/roof-repair", html: contact(form()).html }], ctxFor("trades_replacement"))).toEqual(["ADR-0028 form-placement"]);
    const midHome = { path: "/", html: pageWith("/", `<section id="cta" class="band k-cta"><div class="wrap">${form()}</div></section><section id="faq" class="band k-faq"></section>`) };
    expect(rules([midHome], ctxFor("trades_replacement"))).toEqual(["ADR-0028 form-placement"]);
    expect(rules([contact(form() + form())], ctxFor("trades_replacement"))).toContain("ADR-0028 form-count");
  });

  it("planted: a missing, extra, renamed or wrong-kind field fails", () => {
    const ctx = ctxFor("trades_replacement");
    const planted: Array<[string, string]> = [
      ["missing phone", ["name", "email", "message", "town_or_zip"].map((k) => field(k as LeadFieldKey)).join("")],
      ["missing the extra", BASE.map((k) => field(k)).join("")],
      ["a rating field", [...BASE, "town_or_zip"].map((k) => field(k as LeadFieldKey)).join("") + `<label for="r">Rate us</label><input id="r" name="rating" type="number">`],
      ["the other pack's extra", [...BASE, "vehicle"].map((k) => field(k as LeadFieldKey)).join("")],
      ["a select", [...BASE, "town_or_zip"].map((k) => field(k as LeadFieldKey)).join("") + `<select name="when"><option>Now</option></select>`],
      ["email made required", [...BASE, "town_or_zip"].map((k) => (k === "email" ? field(k, { required: true }) : field(k as LeadFieldKey))).join("")],
      ["phone not required", [...BASE, "town_or_zip"].map((k) => (k === "phone" ? field(k, { required: false }) : field(k as LeadFieldKey))).join("")],
      ["the request over 1000", [...BASE, "town_or_zip"].map((k) => (k === "message" ? field(k, { maxLength: 5000 }) : field(k as LeadFieldKey))).join("")],
      ["phone as text", [...BASE, "town_or_zip"].map((k) => (k === "phone" ? field(k, { control: "text" }) : field(k as LeadFieldKey))).join("")],
      ["a label that is not the pack's", [...BASE, "town_or_zip"].map((k) => (k === "message" ? field(k, { label: "Tell us how we did" }) : field(k as LeadFieldKey))).join("")],
      ["an unlabeled field", [...BASE, "town_or_zip"].map((k) => (k === "name" ? `<input id="lf-name" name="name" type="text" maxlength="100" required>` : field(k as LeadFieldKey))).join("")],
      ["a checkbox", [...BASE, "town_or_zip"].map((k) => field(k as LeadFieldKey)).join("") + `<input type="checkbox" name="marketing" checked>`],
    ];
    for (const [what, fieldsHtml] of planted) expect(rules([contact(form({ fieldsHtml }))], ctx), what).toContain("ADR-0028 form-fields");
  });

  it("planted: no honeypot, or a visible, focusable or autofilled one, fails", () => {
    const ctx = ctxFor("trades_replacement");
    expect(rules([contact(form({ honeypot: "" }))], ctx)).toContain("ADR-0028 form-honeypot");
    expect(rules([contact(form({ honeypot: `<input name="${LEAD_HONEYPOT_FIELD}" autocomplete="off" tabindex="-1">` }))], ctx)).toContain("ADR-0028 form-honeypot");
    expect(rules([contact(form({ honeypot: `<div aria-hidden="true"><input name="${LEAD_HONEYPOT_FIELD}" autocomplete="off"></div>` }))], ctx)).toContain("ADR-0028 form-honeypot");
    expect(rules([contact(form({ honeypot: `<div aria-hidden="true"><input name="${LEAD_HONEYPOT_FIELD}" tabindex="-1"></div>` }))], ctx)).toContain("ADR-0028 form-honeypot");
  });

  it("planted: no consent line, or one not directly above the button, fails; so does a wrong or second button", () => {
    const ctx = ctxFor("trades_replacement");
    expect(rules([contact(form({ consent: "" }))], ctx)).toContain("ADR-0028 form-consent");
    const below = form({ consent: "", button: `<button type="submit">Send Request</button><p ${LEAD_CONSENT_ATTR}>Consent line.</p>` });
    expect(rules([contact(below)], ctx)).toContain("ADR-0028 form-consent");
    expect(rules([contact(form({ button: `<button type="submit">Submit</button>` }))], ctx)).toContain("ADR-0028 form-button");
    expect(rules([contact(form({ button: `<button type="submit">Send Request</button><button type="submit">Send Request</button>` }))], ctx)).toContain("ADR-0028 form-button");
  });

  it("is inactive on a page with no form: every rule is silent", () => {
    const plain = { path: "/contact", html: pageWith("/contact", `<section id="contact" class="band k-contact"><p>Call us.</p></section>`) };
    for (const pack of ["trades_replacement", "medical_dental"] as const) expect(lf([plain], ctxFor(pack))).toEqual([]);
    expect(lf([plain], { siteUrl: "https://test.example" })).toEqual([]);
  });
});
