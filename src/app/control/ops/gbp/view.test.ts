import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { navPages } from "../_components/ops-nav";
import { GbpManagerOps } from "./view";

const render = (view: Parameters<typeof GbpManagerOps>[0]["view"]) => renderToStaticMarkup(createElement(GbpManagerOps, { view }));

describe("/ops Business Profile managers", () => {
  it("is off and dark with the flag off: one line, and not in the nav", () => {
    expect(render({ kind: "off" })).toContain("Off. GBP_ENABLED is false");
    expect(navPages({ gbp: false, shop: false }).map((n) => n.href)).not.toContain("/ops/gbp");
    expect(navPages({ gbp: true, shop: false }).map((n) => n.href)).toContain("/ops/gbp");
  });

  it("shows counts, failures and an overdue removal", () => {
    const html = render({
      kind: "rows",
      writes: [],
      counts: { invited: 1, pending: 0, accepted: 1, declined: 0, removed: 0 },
      failing: 1,
      overdue: 1,
      rows: [
        {
          tenantSlug: "woodward-plumbing",
          state: "accepted",
          invitedAt: new Date("2026-11-09T15:00:00Z"),
          googleInvitation: "accounts/1/invitations/i",
          locationId: "9876543210",
          acceptedAt: new Date("2026-11-09T15:00:00Z"),
          declineReason: null,
          removeRequestedAt: new Date("2026-11-09T15:00:00Z"),
          removalDueBy: new Date("2026-11-18T00:00:00Z"),
          removalOverdue: true,
          failure: "remove_failed",
          failureAt: new Date("2026-11-09T15:00:00Z"),
          failureKind: "unavailable",
        },
      ],
    });
    expect(html).toContain("Accepted: 1");
    expect(html).toContain("Remove failed: unavailable");
    expect(html).toContain("Overdue, Nov 18, 2026");
    // removeRequestedAt is also set on cancellation and a failed access check (INV-5).
    expect(html).toContain("seven business days after it was requested (INV-5)");
    expect(html).not.toContain("owner asked");
  });

  it("uses the shared ops table, so cells hold one line and the region scrolls at 390px", () => {
    // Layout itself is proven by scripts/screenshot-ops-gbp.tsx at 390 and 1280;
    // this pins the structure that layout depends on.
    const html = render({
      kind: "rows",
      writes: [],
      counts: { invited: 0, pending: 0, accepted: 1, declined: 0, removed: 0 },
      failing: 1,
      overdue: 0,
      rows: [
        {
          tenantSlug: "woodward-plumbing",
          state: "accepted",
          invitedAt: new Date("2026-11-09T15:00:00Z"),
          googleInvitation: "accounts/1/invitations/i",
          locationId: "9876543210123456789",
          acceptedAt: new Date("2026-11-09T15:00:00Z"),
          declineReason: null,
          removeRequestedAt: null,
          removalDueBy: null,
          removalOverdue: false,
          failure: "location_unresolved",
          failureAt: new Date("2026-11-09T15:00:00Z"),
          failureKind: "not_found",
        },
      ],
    });
    expect(html).toMatch(/<div class="ops-scroll" role="region" aria-labelledby="gbp-invites-note" tabindex="0"><table class="ops-table">/);
    expect(html).toContain('<td class="ops-mono">9876543210123456789</td>');
    expect(html).not.toContain("<code>");
    expect(html).not.toContain("word-break:break-all");
  });

  it("renders the empty state as one note, not a table with a colspan row", () => {
    const html = render({ kind: "rows", counts: { invited: 0, pending: 0, accepted: 0, declined: 0, removed: 0 }, failing: 0, overdue: 0, rows: [], writes: [] });
    expect(html).toContain('<p class="ops-empty">No invitations yet.</p>');
    expect(html).not.toContain("<table");
    expect(html).not.toContain("colSpan");
    expect(html).not.toContain("colspan");
  });

  it("lists recent writes, marks a late notice, and says when there are none or they cannot be read", () => {
    const base = { kind: "rows" as const, rows: [], counts: { invited: 0, pending: 0, accepted: 0, declined: 0, removed: 0 }, failing: 0, overdue: 0 };
    const at = new Date("2026-11-09T15:00:00Z");
    const html = render({ ...base, writes: [{ tenantSlug: "woodward-plumbing", performedAt: at, what: "Hours", notifiedAt: null, noticeLate: true }] });
    expect(html).toContain('<table class="ops-table">');
    expect(html).toContain("<td>Hours</td>");
    expect(html).toContain("Late, not sent");
    expect(html).toContain("Nov 9, 2026, 10:00");
    expect(render({ ...base, writes: [] })).toContain('<p class="ops-empty">No profile writes yet.</p>');
    expect(render({ ...base, writes: null })).toContain("Recent writes could not be read.");
  });
});
