import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it } from "vitest";
import { ACCOUNT_PRIVATE_LINK_LINE } from "@/app/_lib/accounts/copy";
import {
  PUBLISH_BUTTON,
  PUBLISH_HOLD_LINE,
  PUBLISH_LINES,
  REVIEW_CHECKBOX,
  REVIEW_HEADING,
  REVIEW_UNAVAILABLE,
  publicAddressLine,
  publishLine,
} from "@/app/_lib/publish/copy";
import { ownerPublish, ownerPublishView, reviewHref, type OwnerPublishView } from "@/app/_lib/publish/review";
import { activePlan, builtServed, ownerSuppliedProof, stubSource, tempPublishStore, vandenbergFacts } from "@/app/_lib/publish/testing";
import type { ProspectRecord, ServedSite } from "@/app/_lib/sites/store";
import { PUBLISH_LIVE } from "@/app/control/_components/launch-flags";
import { AccountView } from "./view";
import { PublishSection } from "./publish";
import { statusPanel, PANEL_ANCHORS, type StatusPanelInput } from "./status-panel";

/**
 * ADR-0034 on /account: the review step, the launch hold line, the public
 * address once live, and the owner's "Confirm and publish". The private link
 * line and the Coming soon rows are pinned unchanged where nothing is live.
 */

const SLUG = "alpha-roofing";
const LINK = `https://${SLUG}.customerready.app/?k=token`;
const AT = new Date("2026-10-17T21:00:00.000Z");
const OWNER = { accountId: "acct_alpha", email: "owner@alpha.example" };
const noop = async () => undefined;

let record: ProspectRecord;
let served: ServedSite;

beforeAll(async () => {
  record = { slug: SLUG, facts: vandenbergFacts(), proof: ownerSuppliedProof() };
  served = await builtServed(SLUG, record);
}, 60_000);

function account(opts: { publicAddress?: string | null; publish?: OwnerPublishView; message?: string | null } = {}): string {
  return renderToStaticMarkup(
    createElement(AccountView, {
      businessName: "Alpha Roofing",
      email: OWNER.email,
      subscription: activePlan(SLUG),
      previewLink: LINK,
      renewal: null,
      receiptRows: [],
      statusView: { state: "active", line: null, canceledSiteLine: null, exportProfile: null, exportSite: null },
      query: {},
      cancelAction: noop,
      chooseTierAction: noop,
      updateCardAction: noop,
      publicAddress: opts.publicAddress ?? null,
      publish: opts.publish ? createElement(PublishSection, { view: opts.publish, action: noop, message: opts.message ?? null, now: AT }) : null,
    }),
  );
}

const REVIEW: OwnerPublishView = {
  kind: "review",
  pages: [
    { path: "/", title: "Alpha Roofing", href: reviewHref(SLUG, "customerready.app", "tok", "/") },
    { path: "/roof-repair", title: "Roof repair", href: reviewHref(SLUG, "customerready.app", "tok", "/roof-repair") },
  ],
  confirmedAt: null,
  hold: true,
};

describe("the published panel", () => {
  it("keeps the private link line and the private link until the site is live", () => {
    const html = account();
    expect(html).toContain(`<p class="np-body">${ACCOUNT_PRIVATE_LINK_LINE}</p>`);
    expect(html).toContain(`Your site: <a href="${LINK.replace(/&/g, "&amp;")}">`);
    expect(html).not.toContain("Your site is public");
  });

  it("names the real public address once live, in place of the private link line", () => {
    const html = account({ publicAddress: `${SLUG}.customerready.app` });
    expect(publicAddressLine(`${SLUG}.customerready.app`)).toBe("Your site is public at alpha-roofing.customerready.app.");
    expect(html).toContain(`<p class="np-body">${publicAddressLine(`${SLUG}.customerready.app`)}</p>`);
    expect(html).toContain(`Your site: <a href="https://${SLUG}.customerready.app">https://${SLUG}.customerready.app</a>`);
    expect(html).not.toContain(ACCOUNT_PRIVATE_LINK_LINE);
    expect(html).not.toContain("?k=");
  });
});

describe("the review step", () => {
  it("links every page as it will publish, with the box and the button, and the hold line", () => {
    const html = account({ publish: REVIEW });
    expect(html).toContain(REVIEW_HEADING);
    expect(html).toContain('id="publish-h"');
    for (const p of REVIEW.kind === "review" ? REVIEW.pages : []) expect(html).toContain(`href="${p.href.replace(/&/g, "&amp;")}"`);
    expect(REVIEW.kind === "review" && REVIEW.pages[1]!.href).toBe(`https://${SLUG}.customerready.app/roof-repair?k=tok&view=publish`);
    expect(html).toContain(REVIEW_CHECKBOX);
    expect(html).toContain('<input type="checkbox" required="" name="reviewed" value="yes"/>');
    expect(html).toContain(PUBLISH_BUTTON);
    expect(html).toContain(PUBLISH_HOLD_LINE);
    // The review sits under the status card, above everything else.
    expect(html.indexOf(REVIEW_HEADING)).toBeGreaterThan(html.indexOf(ACCOUNT_PRIVATE_LINK_LINE));
  });

  it("says when the owner confirmed these pages", () => {
    const html = account({ publish: { ...REVIEW, confirmedAt: "2026-10-17T21:00:00.000Z" } as OwnerPublishView });
    expect(html).toContain("You confirmed these pages on Saturday, October 17.");
  });

  it("shows the last attempt's line in place of the hold line", () => {
    const html = account({ publish: REVIEW, message: publishLine("launch_hold") });
    expect(html).toContain(`role="status">${PUBLISH_HOLD_LINE}</p>`);
    expect(html.split(PUBLISH_HOLD_LINE)).toHaveLength(2);
  });

  it("one plain line when the pages cannot be shown, and nothing for hidden or live", () => {
    expect(account({ publish: { kind: "unavailable" } })).toContain(REVIEW_UNAVAILABLE.replace("'", "&#x27;"));
    expect(account({ publish: { kind: "unavailable" } })).not.toContain(PUBLISH_BUTTON);
    expect(account({ publish: { kind: "hidden" } })).not.toContain(REVIEW_HEADING);
    expect(account({ publish: { kind: "live", publishedAt: AT.toISOString() } })).not.toContain(REVIEW_HEADING);
  });

  it("every code the action returns has a plain line, and an unknown code has none", () => {
    for (const [code, line] of Object.entries(PUBLISH_LINES)) {
      expect(publishLine(code)).toBe(line);
      for (const dash of [0x2013, 0x2014]) expect(line).not.toContain(String.fromCharCode(dash));
    }
    expect(publishLine("anything")).toBeNull();
    expect(publishLine(undefined)).toBeNull();
    expect(PUBLISH_LINES.launch_hold).toMatch(/^Publishing opens soon\./);
  });
});

describe("the status panel", () => {
  const base: StatusPanelInput = {
    subscription: { state: "active", tier: "foundation", live: true, publishedAt: null },
    displayState: "active",
    stateLine: null,
    facts: "off",
    saleHeld: false,
    checkoutLive: false,
    domain: { kind: "not_yet", reason: "not_live" },
    quoteFormLive: false,
    change: null,
    paymentConfirming: false,
  };
  const site = (input: StatusPanelInput) => statusPanel(input).rows.find((r) => r.key === "site")!.value;

  it("the Site row is the private link until live, then the public address", () => {
    expect(site(base)).toBe("Private link only");
    expect(site({ ...base, publicHost: null })).toBe("Private link only");
    expect(site({ ...base, publicHost: `${SLUG}.customerready.app` })).toBe(`Public at ${SLUG}.customerready.app`);
  });

  it("a verified domain on a site that is not live is not public", () => {
    const verified = {
      kind: "connected",
      row: { slug: SLUG, domain: "alpha.com", status: "verified", records: [], lastCheckedAt: null, verifiedAt: null, createdAt: AT.toISOString(), ssl: "issued" },
      serving: true,
    } as StatusPanelInput["domain"];
    expect(site({ ...base, domain: verified, publicHost: null })).toBe("Private link only");
    expect(site({ ...base, domain: verified, publicHost: "alpha.com" })).toBe("Public at alpha.com");
  });

  it("unbuilt features stay Coming soon", () => {
    const rows = statusPanel({ ...base, publicHost: `${SLUG}.customerready.app` }).rows;
    expect(rows.find((r) => r.key === "domain")!.value).toBe("Coming soon");
    expect(rows.find((r) => r.key === "quote_form")!.value).toBe("Coming soon");
  });

  it("the next step is the review while it is open", () => {
    expect(statusPanel({ ...base, reviewNeeded: true }).next).toEqual({ key: "review_site", label: "Review your site and publish it", href: PANEL_ANCHORS.publish });
    expect(statusPanel({ ...base, reviewNeeded: false }).next.key).toBe("none");
  });
});

describe("ownerPublishView and ownerPublish", () => {
  const view = (store = tempPublishStore(), sub = activePlan(SLUG), token: string | null = "tok") =>
    ownerPublishView(SLUG, sub, { root: "customerready.app", token }, { store, source: stubSource({ record, served }) });

  it("an active plan sees every page of the served version, linked for review", async () => {
    const v = await view();
    expect(v.kind).toBe("review");
    if (v.kind !== "review") return;
    expect(v.pages.map((p) => p.path)).toEqual(served.inputs!.pages.map((p) => p.path));
    expect(v.pages[0]!.href).toBe(`https://${SLUG}.customerready.app/?k=tok&view=publish`);
    expect(v.confirmedAt).toBeNull();
    expect(v.hold).toBe(!PUBLISH_LIVE);
  });

  it("no plan, or no share secret, shows no review", async () => {
    expect((await view(tempPublishStore(), activePlan(SLUG, { state: "claimed" }))).kind).toBe("hidden");
    expect((await view(tempPublishStore(), activePlan(SLUG), null)).kind).toBe("unavailable");
  });

  it("under the launch hold, Confirm and publish records who and when, and answers launch_hold", async () => {
    const store = tempPublishStore();
    // PUBLISH_LIVE has been on since #113, so the hold is passed explicitly.
    const deps = { live: false, store, source: stubSource({ record, served }), subscription: async () => activePlan(SLUG), now: () => AT, hasPhone: async () => true };
    expect(await ownerPublish(SLUG, OWNER, true, deps)).toBe("launch_hold");
    expect(await store.latestReview(SLUG)).toMatchObject({ accountId: OWNER.accountId, ownerEmail: OWNER.email, siteRef: "v1", confirmedAt: AT.toISOString() });
    expect((await store.state(SLUG)).status).toBe("preview");
    const v = await view(store);
    expect(v.kind === "review" && v.confirmedAt).toBe(AT.toISOString());
    // A second press records no second row for the same pages.
    expect(await ownerPublish(SLUG, OWNER, true, deps)).toBe("launch_hold");
  });

  it("an unticked box records nothing; a plan that is not active records nothing", async () => {
    const store = tempPublishStore();
    const source = stubSource({ record, served });
    expect(await ownerPublish(SLUG, OWNER, false, { store, source, subscription: async () => activePlan(SLUG) })).toBe("review_needed");
    expect(await ownerPublish(SLUG, OWNER, true, { store, source, subscription: async () => activePlan(SLUG, { state: "past_due" }) })).toBe("plan_not_active");
    expect(await store.latestReview(SLUG)).toBeNull();
  });

  it("with publishing open, it goes live and the view says so", async () => {
    const store = tempPublishStore();
    const deps = {
      live: true,
      store,
      source: stubSource({ record, served }),
      subscription: async () => activePlan(SLUG),
      factsGate: async () => ({ kind: "off" as const }),
      hasPhone: async () => true,
      pause: async () => null,
      now: () => AT,
    };
    expect(await ownerPublish(SLUG, OWNER, true, deps)).toBe("live");
    expect(await view(store)).toEqual({ kind: "live", publishedAt: AT.toISOString() });
  });
});
