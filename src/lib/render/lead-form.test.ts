import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { itWithReference, referenceDoc } from "@/test/reference-docs";
import { BusinessFacts, type ProofFeed, type SitePage, type SitePlan } from "@/lib/schemas/site";
import { LEAD_CONSENT_ATTR, LEAD_FORM_INERT_OPEN, LEAD_HONEYPOT_FIELD, leadFormGoesHere, liveLeadFormOpen } from "@/lib/schemas/lead";
import { leadFormFor } from "@/lib/industry/packs";
import { setProviders } from "@/lib/providers";
import { fakeModelProvider } from "@/lib/providers/models/fake";
import { generateSite } from "@/lib/pipeline/run";
import { loadFixtureProof } from "@/lib/pipeline/fixture-proof";
import { gateRenderedSite } from "@/lib/pipeline/qa-rendered";
import { contrastRatio } from "@/lib/pipeline/qa";
import { THEME_IDS, theme as getTheme } from "@/lib/design/themes";
import { derivePresentation } from "@/lib/design/derive";
import { everyPresentation, presentationColor } from "@/lib/design/variation";
import { LEAD_COPY, notSentPageHtml, SENT_MARKER, sentPageHtml } from "@/app/_lib/leads/copy";
import { inSiteChrome } from "@/app/_lib/leads/result-chrome";
import { renderSite } from "./html";
import { LEAD_FORM_COPY, LEAD_NOTICE_PATH, leadFormCss } from "./lead-form";

/**
 * The quote form as the renderer draws it (ADR-0028; docs/03 rulings ll1 to
 * ll3b, SG6). Test files sit outside the LF7 fence, so this one may read the
 * platform's pinned copy and hold the renderer's strings to it.
 */

const FIXTURE_DIR = join(process.cwd(), "src", "lib", "pipeline", "__fixtures__");
const FIXTURES = readdirSync(FIXTURE_DIR).filter((f) => statSync(join(FIXTURE_DIR, f)).isDirectory()).sort();
const DOC = referenceDoc("docs/03-compliance.md").replace(/\s+/g, " ");

interface Generated {
  facts: BusinessFacts;
  plan: SitePlan;
  pages: SitePage[];
  proof?: ProofFeed;
}
const generated = new Map<string, Generated>();

beforeAll(async () => {
  for (const fixture of FIXTURES) {
    const dir = join(FIXTURE_DIR, fixture);
    setProviders({
      models: fakeModelProvider(dir),
      places: null as never,
      gbp: null as never,
      domains: null as never,
      email: null as never,
      outbound: null as never,
    });
    const facts = BusinessFacts.parse(JSON.parse(readFileSync(join(dir, "facts.json"), "utf8")) as unknown);
    const proof = existsSync(join(dir, "proof.json")) ? loadFixtureProof(dir) : undefined;
    const result = await generateSite(facts, { ...(proof ? { proof } : {}), surface: "preview" });
    generated.set(fixture, { facts, plan: result.plan, pages: result.pages, ...(proof ? { proof } : {}) });
  }
}, 60_000);

const SITE = (fixture: string) => `https://${fixture}.customerready.app`;

function render(fixture: string, theme: (typeof THEME_IDS)[number], previewBanner: boolean): { path: string; html: string }[] {
  const g = generated.get(fixture)!;
  const plan = { ...g.plan, theme };
  return g.pages.map((page) => ({
    path: page.path,
    html: renderSite({
      facts: g.facts,
      plan,
      pages: g.pages,
      activePath: page.path,
      siteUrl: SITE(fixture),
      controlUrl: "https://control.example",
      previewBanner,
      presentation: derivePresentation(fixture, theme, plan.pack),
      ...(g.proof ? { proof: g.proof } : {}),
    }),
  }));
}

const formOf = (html: string) => html.match(/<form class="nl-lead"[\s\S]*?<\/form>/)?.[0] ?? null;

describe("the quote form's words", () => {
  it("are the platform's pinned constants, character for character", () => {
    expect(LEAD_FORM_COPY.labels).toEqual({
      name: LEAD_COPY.LABEL_NAME,
      phone: LEAD_COPY.LABEL_PHONE,
      email: LEAD_COPY.LABEL_EMAIL,
      message: LEAD_COPY.LABEL_MESSAGE,
      town_or_zip: LEAD_COPY.LABEL_TOWN_OR_ZIP,
      vehicle: LEAD_COPY.LABEL_VEHICLE,
    });
    expect(LEAD_FORM_COPY.consent).toBe(LEAD_COPY.CONSENT_LINE);
    expect(LEAD_FORM_COPY.noticeLink).toBe(LEAD_COPY.NOTICE_LINK);
    expect(LEAD_FORM_COPY.inert).toBe(LEAD_COPY.INERT_LINE);
    expect(LEAD_FORM_COPY.inertCall).toBe(LEAD_COPY.INERT_CALL_LINE);
  });

  itWithReference("are each quoted in docs/03 as Approved, and SG6's sentence is SG6's", () => {
    for (const line of [
      ...Object.values(LEAD_FORM_COPY.labels),
      LEAD_FORM_COPY.consent,
      LEAD_FORM_COPY.noticeLink,
      LEAD_FORM_COPY.inert,
      LEAD_FORM_COPY.inertCall,
      LEAD_COPY.LEAD_BUTTON,
    ]) {
      expect(DOC, line).toContain(`Approved: "${line}"`);
    }
    expect(DOC).toContain(`says "${LEAD_FORM_COPY.sample}" beside its button`);
  });

  it("links the notice at the path the platform serves it from", () => {
    expect(existsSync(join(process.cwd(), "src/app/site/%5Flead", LEAD_NOTICE_PATH.replace("/_lead/", ""), "route.ts"))).toBe(true);
  });
});

describe("the quote form on every fixture page, in all five themes (ADR-0028)", () => {
  it.each(FIXTURES)("%s: drawn exactly where the pack places it, inert, and the gate's ADR-0028 rules pass", (fixture) => {
    const g = generated.get(fixture)!;
    const expected = leadFormFor(g.plan.pack, g.facts.practiceArea ? { practiceArea: g.facts.practiceArea } : {});
    let drawn = 0;
    for (const theme of THEME_IDS) {
      for (const banner of [true, false]) {
        const pages = render(fixture, theme, banner);
        const findings = gateRenderedSite(pages, { siteUrl: SITE(fixture), pack: g.plan.pack, facts: g.facts });
        expect(findings.filter((f) => f.rule.startsWith("ADR-0028")), `${fixture} ${theme}`).toEqual([]);
        for (const { path, html } of pages) {
          const form = formOf(html);
          const page = g.pages.find((p) => p.path === path)!;
          // The one placement rule the gate also reads: the first band on the page where it says yes.
          const sitePaths = g.pages.map((p) => p.path);
          const here = expected
            ? page.sections.some((s, i) => leadFormGoesHere(expected, sitePaths, { path, sectionKind: s.kind, isLastSection: i === page.sections.length - 1 }))
            : false;
          expect(form !== null, `${fixture} ${theme} ${path}`).toBe(here);
          // The rules ship only with the form, so every other page is unchanged.
          expect(html.includes(".nl-lead{"), `${fixture} ${theme} ${path}`).toBe(form !== null);
          if (!form) continue;
          drawn += 1;
          expect(form.startsWith(LEAD_FORM_INERT_OPEN)).toBe(true);
          expect(form.split("<form").length).toBe(2);
          expect(form).toContain(`name="${LEAD_HONEYPOT_FIELD}" tabindex="-1" autocomplete="off"`);
          if (g.facts.sample) {
            // SG6: its sentence above the button, no inert line, no consent line, no link off the sample.
            expect(form).toContain(`<p class="nl-consent" ${LEAD_CONSENT_ATTR}>${LEAD_FORM_COPY.sample}</p><button type="submit"`);
            expect(form).not.toContain(LEAD_FORM_COPY.inert);
            expect(form).not.toContain(LEAD_NOTICE_PATH);
            expect(form).not.toContain("By sending this");
          } else {
            const name = g.facts.displayName.replace(/&/g, "&amp;");
            expect(form).toContain(LEAD_FORM_COPY.consent.replace(/\{business\}/g, name));
            expect(form).toContain(`<a href="${LEAD_NOTICE_PATH}">${LEAD_FORM_COPY.noticeLink}</a></p><button type="submit" class="nl-send">Send Request</button>`);
            expect(form).toContain(`<p class="nl-inert">${LEAD_FORM_COPY.inert}`);
            expect(form.includes("To reach ")).toBe(Boolean(g.facts.phone));
          }
        }
      }
    }
    // Every site of a pack with a form carries it (ll4 item 4): vandenberg on its home close and /contact, bare-listing on its one page.
    if (fixture === "vandenberg-roofing") expect(drawn).toBe(THEME_IDS.length * 2 * 2);
    if (fixture === "bare-listing") expect(drawn).toBe(THEME_IDS.length * 2);
  });

  it("the live opening, as the serve switch writes it, passes the gate as live, and the inert line hides itself in CSS", () => {
    const g = generated.get("vandenberg-roofing")!;
    const token = `${"1".repeat(13)}.${"a".repeat(43)}`;
    const pages = render("vandenberg-roofing", "ironwood", false).map((p) => ({ ...p, html: p.html.split(LEAD_FORM_INERT_OPEN).join(liveLeadFormOpen(token)) }));
    expect(pages.some((p) => p.html.includes('data-nl-lead="live"'))).toBe(true);
    const findings = gateRenderedSite(pages, { siteUrl: SITE("vandenberg-roofing"), pack: g.plan.pack, facts: g.facts, leadFormState: "live" });
    expect(findings.filter((f) => f.rule.startsWith("ADR-0028"))).toEqual([]);
    expect(leadFormCss(getTheme("ironwood"))).toContain('.nl-lead[data-nl-lead="live"] .nl-inert{display:none}');
  });

  it("the sent and not sent pages sit in the real site's chrome in every theme, noindex, with no canonical", () => {
    const business = { name: "Vandenberg Roofing", phone: "(313) 884-0142" };
    for (const theme of THEME_IDS) {
      const home = render("vandenberg-roofing", theme, false).find((p) => p.path === "/")!.html;
      for (const plain of [sentPageHtml(business), notSentPageHtml(business)]) {
        const out = inSiteChrome(plain, home);
        expect(out, theme).not.toBe(plain);
        expect(out, theme).toContain('<article class="legal-doc nl-result" data-nl-lead-result=');
        expect(out, theme).toContain("<footer");
        expect(out.match(/<meta name="robots" content="[^"]*">/g), theme).toEqual(['<meta name="robots" content="noindex, nofollow">']);
        expect(out, theme).not.toContain('rel="canonical"');
        // Issue #815: the home's share tags would describe the home page, not this one.
        expect(home, theme).toContain('property="og:title"');
        expect(out, theme).not.toMatch(/<meta (?:property="og:|name="twitter:)/);
        expect(out, theme).not.toContain("application/ld+json");
        expect(out, theme).not.toContain("<form");
        expect(out.split("<main").length - 1, theme).toBe(1);
      }
      expect(inSiteChrome(sentPageHtml(business), home)).toContain(SENT_MARKER);
    }
  });

  it("pages that draw the form keep a field the browser scrolls to clear of the sticky header and, on a phone, the call bar", () => {
    const css = leadFormCss(getTheme("ironwood"));
    expect(css).toContain("html{scroll-padding-top:128px}");
    expect(css).toContain("@media (max-width:759px){html{scroll-padding-bottom:calc(var(--callbar-h,66px) + 16px)}}");
  });

  it("no form where the pack draws none: a held practice area", () => {
    const g = generated.get("tallypine-bookkeeping")!;
    expect(g.plan.pack).toBe("professional_b2b");
    for (const area of ["law", "insurance", "financial_advice"] as const) {
      const facts = BusinessFacts.parse({ ...g.facts, practiceArea: area });
      for (const page of g.pages) {
        const html = renderSite({ facts, plan: g.plan, pages: g.pages, activePath: page.path, siteUrl: SITE("tallypine-bookkeeping") });
        expect(html).not.toContain("<form");
      }
    }
  });
});

describe("the quote form's colours: theme tokens only, AA in every presentation", () => {
  it("every pair the form draws passes 4.5:1, and the field edge clears 3:1, in every theme and accent", () => {
    for (const p of everyPresentation()) {
      const c = presentationColor(p);
      const id = `${p.theme.id}/${p.ids.accent}`;
      expect(contrastRatio(c.ink, c.surface), `${id} label and value`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(c.inkMuted, c.surface), `${id} consent line`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(c.accentInk, c.accent), `${id} button`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(c.inkMuted, c.surface), `${id} field edge`).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(c.accent, c.surface), `${id} focus ring`).toBeGreaterThanOrEqual(3);
    }
    // No colour literal in the form's rules: tokens only.
    expect(leadFormCss(getTheme("foundry"))).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
  });
});

describe("the call stays primary on a close that carries the form", () => {
  it("adds the hero's own call fallback above the form only when the close names no call and a phone is on record", () => {
    const g = generated.get("vandenberg-roofing")!;
    const home = g.pages.find((p) => p.path === "/")!;
    const cta = home.sections.at(-1)!;
    expect(cta.kind).toBe("cta");
    const tel = 'href="tel:+13138840142"';
    const draw = (sections: typeof home.sections, facts: BusinessFacts) => {
      const pages = g.pages.map((p) => (p.path === "/" ? { ...p, sections } : p));
      return renderSite({ facts, plan: g.plan, pages, activePath: "/", siteUrl: SITE("vandenberg-roofing") });
    };
    const close = (html: string) => html.slice(html.indexOf('class="band k-cta'));
    // As written, with its own call: unchanged, one call.
    const written = close(draw(home.sections, g.facts));
    expect(written.split(tel).length - 1).toBeGreaterThan(0);
    // Its call taken out: the fallback, "Call {phone}", comes back above the form.
    const noCall = [...home.sections.slice(0, -1), { ...cta, actions: cta.actions.filter((a) => a.kind !== "call" && !a.href.startsWith("tel:")) }];
    const fallback = close(draw(noCall, g.facts));
    expect(fallback).toContain(`<a class="btn ghost act-call" ${tel}><span>Call ${g.facts.phone}</span></a>`);
    expect(fallback.indexOf(tel)).toBeLessThan(fallback.indexOf(LEAD_FORM_INERT_OPEN));
    // No phone on record: no fallback.
    const { phone: _phone, ...rest } = g.facts;
    void _phone;
    expect(close(draw(noCall, BusinessFacts.parse(rest)))).not.toContain("act-call");
  });
});
