import { afterEach, describe, expect, it } from "vitest";
import { PROSPECT_SITES_PUBLIC } from "./flag";
import { prospectNoticeHtml, prospectNoticeLinks, prospectNoticeText, withProspectNotice } from "./prospect-notice";

/**
 * Issue #41, comment 6778079097: Brendan's exact approved wording. The
 * literal below is the test's own copy of his words; the module must match
 * it character for character.
 */

const APPROVED = "CustomerReady made this site for {Business name} from public info. {Business name} doesn't run it. Own this business? Claim it, or ask us to remove it. We take it down within 1 business day.";

const LINKS = { claimHref: "https://customerready.app/claim/alpha-roofing?k=tok", takedownHref: "https://customerready.app/takedown/alpha-roofing" };

afterEach(() => {
  delete process.env.PREVIEW_SHARE_SECRET;
});

describe("the prospect-site notice", () => {
  it("the flag ships off", () => {
    expect(PROSPECT_SITES_PUBLIC).toBe(false);
  });

  it("the text is Brendan's approved wording with the business name in both places", () => {
    expect(prospectNoticeText("Alpha Roofing")).toBe(APPROVED.split("{Business name}").join("Alpha Roofing"));
  });

  it("the markup strips to that text exactly, links Claim it and ask us to remove it, and escapes the name", () => {
    const html = prospectNoticeHtml("A & B <Roofing>", LINKS);
    expect(html.replace(/<[^>]+>/g, "").replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")).toBe(prospectNoticeText("A & B <Roofing>"));
    expect(html).toContain(`<a href="${LINKS.claimHref}" rel="nofollow">Claim it</a>`);
    expect(html).toContain(`<a href="${LINKS.takedownHref}" rel="nofollow">ask us to remove it</a>`);
    expect(html).not.toContain("<Roofing>");
    expect(html).toContain('aria-label="About this site"');
  });

  it("sits first in the body with its own style in the head; a document with no body is unchanged", () => {
    const doc = '<!doctype html><html><head><meta charset="utf-8"></head><body data-theme="x"><a class="skip" href="#main">Skip</a><main></main></body></html>';
    const out = withProspectNotice(doc, "Alpha Roofing", LINKS);
    expect(out.indexOf("<style>.cr-prospect-note")).toBeLessThan(out.indexOf("</head>"));
    expect(out.indexOf('<aside class="cr-prospect-note"')).toBeLessThan(out.indexOf('class="skip"'));
    expect(out.indexOf('<body data-theme="x">')).toBeLessThan(out.indexOf('<aside class="cr-prospect-note"'));
    expect(withProspectNotice("<p>no document</p>", "Alpha Roofing", LINKS)).toBe("<p>no document</p>");
  });

  it("the links: the claim flow with a minted share token when a secret exists, the bare claim path when none does, the removal form always", async () => {
    process.env.PREVIEW_SHARE_SECRET = "0123456789abcdef0123456789abcdef";
    const withToken = await prospectNoticeLinks("alpha-roofing");
    expect(withToken.claimHref).toMatch(/^https:\/\/customerready\.app\/claim\/alpha-roofing\?k=[A-Za-z0-9_.-]+$/);
    expect(withToken.takedownHref).toBe("https://customerready.app/takedown/alpha-roofing");
    delete process.env.PREVIEW_SHARE_SECRET;
    expect((await prospectNoticeLinks("alpha-roofing")).claimHref).toBe("https://customerready.app/claim/alpha-roofing");
  });
});
