import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { OwnerTownView } from "@/app/_lib/accounts/town-evidence";
import { PRICING_PAGE, TIER_LINEUPS } from "@/app/_lib/billing/copy";
import { TOWN_NO_AREA_LINE } from "@/app/_lib/accounts/town-evidence-copy";
import { TIER_PAGE_CAPS } from "@/lib/billing/tier-caps";
import type { TownEvidence } from "@/lib/schemas/site";
import { TownPagesSection } from "./town-pages";

/**
 * Issue #487, definition of done item 1: /account collects per-town evidence.
 * The action and store are tested elsewhere; this renders the form the owner
 * sees, in each state. Nothing here is public wording.
 */

const action = async () => ({ kind: "idle" as const });
const entry: TownEvidence = {
  town: "Harper Woods",
  job: "Replaced a split flashing on a 1950s brick ranch.",
  detail: "Most houses here are older brick ranches with tight attic access.",
  review: { author: "Dana K.", body: "They showed up on time and cleaned the yard before they left.", rating: 4 },
};
const render = (view: OwnerTownView, photos: Array<{ mediaId: string; alt: string }> = []) =>
  renderToStaticMarkup(createElement(TownPagesSection, { view, action, photos }));
const shown = (cap: number, towns: Array<{ town: string; entry: TownEvidence | null; notPrinted?: string }>): OwnerTownView => ({ kind: "shown", cap, towns });

describe("the town page step on /account (#487)", () => {
  it("renders nothing without a paid plan", () => {
    expect(render({ kind: "hidden" })).toBe("");
  });

  it("says there are no towns to add when the service area is empty, with no form", () => {
    const html = render(shown(3, []));
    expect(html).toContain(TOWN_NO_AREA_LINE);
    expect(html).not.toContain("<form");
  });

  it("marks a town with no entry Not added, and offers no Remove", () => {
    const html = render(shown(3, [{ town: "Harper Woods", entry: null }]));
    expect(html).toContain("Not added");
    expect(html).toContain("Save Harper Woods");
    expect(html).not.toContain("Remove");
  });

  it("marks a saved town Saved, pre-fills the form with it, and offers Remove", () => {
    const html = render(shown(3, [{ town: "Harper Woods", entry }]));
    expect(html).toContain(">Saved<");
    expect(html).toContain(entry.job);
    expect(html).toContain(entry.detail);
    expect(html).toContain(entry.review.body);
    expect(html).toContain('value="Dana K."');
    expect(html).toMatch(/<option value="4" selected="">4 stars<\/option>/);
    expect(html).toContain("Remove");
  });

  it("marks an entry that makes no page Saved, not used, and says why in a status note", () => {
    const html = render(shown(3, [{ town: "Harper Woods", entry, notPrinted: "Its review repeats another town's." }]));
    expect(html).toContain("Saved, not used");
    expect(html).toMatch(/<p class="np-error town-note" role="status">[^<]*Its review repeats another town&#x27;s\./);
  });

  it("states each plan's cap from TIER_PAGE_CAPS: 3, 8 and 15", () => {
    for (const [tier, cap] of [["foundation", 3], ["growth", 8], ["command", 15]] as const) {
      expect(TIER_PAGE_CAPS[tier].townPages).toBe(cap);
      expect(render(shown(cap, [{ town: "Harper Woods", entry: null }]))).toContain(`up to ${cap} town pages, for the first ${cap} towns`);
    }
  });

  it("lists a photo only from the owner's approved ones, served from the owner's own route", () => {
    const html = render(shown(3, [{ town: "Harper Woods", entry: null }]), [{ mediaId: "m1", alt: "Flashing repair" }]);
    expect(html).toContain('src="/account/gallery-photo/m1"');
    expect(render(shown(3, [{ town: "Harper Woods", entry: null }]))).not.toContain('type="radio"');
  });

  it("has no sms: link and no third-party file, whatever the state", () => {
    const views = [
      shown(8, [{ town: "Harper Woods", entry }, { town: "Grosse Pointe", entry: null }]),
      shown(8, [{ town: "Harper Woods", entry, notPrinted: "x" }]),
      shown(8, []),
    ];
    for (const view of views) {
      const html = render(view, [{ mediaId: "m1", alt: "Flashing repair" }]);
      expect(html).not.toMatch(/sms:/i);
      expect(html).not.toMatch(/(?:src|href|action)="(?:https?:)?\/\//i);
      expect(html).not.toMatch(/@import|url\(\s*["']?https?:/i);
    }
  });

  it("keeps the #486 guard: the plan copy still does not list town pages", () => {
    // The section is the owner's own step. The plan cards and comparison table stay free of the line until a real town page is live (#576).
    expect(PRICING_PAGE.groups.flatMap((g) => g.rows).map((r) => r.label)).not.toContain("Town pages");
    for (const tier of ["foundation", "growth", "command"] as const) {
      expect(TIER_LINEUPS[tier].features.map((f) => f.text).join(" ")).not.toMatch(/town pages?/i);
    }
    expect(render({ kind: "hidden" })).toBe("");
  });
});
