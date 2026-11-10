import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { OPS_NAV } from "../_components/ops-nav";
import { GbpManagerOps } from "./view";

const render = (view: Parameters<typeof GbpManagerOps>[0]["view"]) => renderToStaticMarkup(createElement(GbpManagerOps, { view }));

describe("/ops Business Profile managers", () => {
  it("is off and dark with the flag off: one line, and not in the nav", () => {
    expect(render({ kind: "off" })).toContain("Off. GBP_ENABLED is false");
    expect(OPS_NAV.map((n) => n.href)).not.toContain("/ops/gbp");
  });

  it("shows counts, failures and an overdue removal", () => {
    const html = render({
      kind: "rows",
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
  });
});
