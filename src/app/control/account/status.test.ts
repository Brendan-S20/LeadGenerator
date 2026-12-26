import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EXPORT_PROFILE, EXPORT_SITE, EXPORT_SITE_NO_DOMAIN } from "@/lib/render/html";
import { canceledSiteLine, exportProfileSentence, exportSiteSentence } from "@/app/_lib/accounts/notices";
import { AccountStatusLine, stateLine, type AccountStatusView } from "./status";

/**
 * The account page's status card, every state, rendered (INV-26 ruling
 * 2026-09-27; INV-28 ruling 2026-09-27 "The account page lines"). The
 * canceled view is built the way the page builds it for a canceled tenant: no
 * registered domain, no manager access, site offline (a cancel unpublishes it).
 */

function render(view: AccountStatusView): string {
  return renderToStaticMarkup(createElement(AccountStatusLine, { view }));
}

/** A test record's view (live false), the page's shape for every state but canceled. */
const plain = (state: AccountStatusView["state"]): AccountStatusView => ({
  state,
  line: stateLine(state, { live: false, read: null, afterLastRetry: "cancel" }),
  canceledSiteLine: null,
  exportProfile: null,
  exportSite: null,
});

const canceledToday: AccountStatusView = {
  state: "canceled",
  line: stateLine("canceled", { live: null, read: null }),
  canceledSiteLine: canceledSiteLine({ kind: "offline" }),
  exportProfile: exportProfileSentence(false),
  exportSite: exportSiteSentence({ kind: "none" }),
};

const text = (html: string) => html.replace(/<[^>]+>/g, "\n").replace(/&#x27;/g, "'");

describe("AccountStatusLine", () => {
  it("canceled, today's tenant: the state line, the site line, the no-domain site sentence alone, and no domain word", () => {
    const html = render(canceledToday);
    expect(html).toContain('data-state="canceled"');
    const body = text(html);
    expect(body).toContain("Your plan is canceled and will not renew. If you have an unpaid bill, we still charge your card for it.");
    expect(body).toContain("Your site is offline now.");
    expect(body).not.toContain("still up");
    expect(body).toContain(EXPORT_SITE_NO_DOMAIN);
    expect(body).not.toContain(EXPORT_PROFILE);
    expect(body).not.toMatch(/\bdomain\b/i);
    expect(body).not.toMatch(/Google Business Profile/);
    expect(body).not.toContain("stopped writing");
  });

  it("canceled with manager access and a registered domain: profile first, site sentence second, separate paragraphs", () => {
    const html = render({ ...canceledToday, exportProfile: EXPORT_PROFILE, exportSite: EXPORT_SITE }).replace(/&#x27;/g, "'");
    const profileAt = html.indexOf(EXPORT_PROFILE);
    const siteAt = html.indexOf(EXPORT_SITE);
    expect(profileAt).toBeGreaterThan(0);
    expect(siteAt).toBeGreaterThan(profileAt);
    expect(html).toContain(`${EXPORT_PROFILE}</p><p class="np-disclosure">${EXPORT_SITE}</p>`);
  });

  it("paused: the ruling's paused line, and nothing about cancel or export", () => {
    const html = render(plain("paused"));
    expect(html).toContain('data-state="paused"');
    expect(text(html)).toContain("Your plan is paused. You won't be charged for the time it's paused. Your public site is offline until your plan turns back on. If your site changed while it was paused, it can go back up after you review it. Your private link still works.");
    expect(html).not.toContain(EXPORT_SITE_NO_DOMAIN);
  });

  it("the other states render their own line and no export block", () => {
    for (const state of ["none", "claimed", "active", "past_due"] as const) {
      const html = render(plain(state));
      expect(html, state).toContain(`data-state="${state}"`);
      expect(html, state).not.toContain("canceled-keeps");
    }
  });
});
