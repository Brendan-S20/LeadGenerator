import { describe, expect, it } from "vitest";
import { OWNER_SITE_LABEL, OWNER_SITE_NOTE, ownerSiteStatusOf, SITE_VISIBILITIES, type PagesApproval } from "./model";

/** Issue #172: the site dimension in owner words, one answer for every visibility and approval. */

describe("ownerSiteStatusOf", () => {
  it("maps every visibility, with every pages approval, to an owner label", () => {
    for (const visibility of SITE_VISIBILITIES) {
      for (const pages of [null, "approved", "awaiting_review"] as (PagesApproval | null)[]) {
        const status = ownerSiteStatusOf({ visibility }, pages);
        expect(OWNER_SITE_LABEL[status]).toBeTruthy();
        expect(OWNER_SITE_NOTE[status]).toBeTruthy();
      }
    }
  });

  it("calls a site live only where the phase 1 model says a paid plan serves it", () => {
    expect(ownerSiteStatusOf({ visibility: "customer_live" }, null)).toBe("paid_live");
    expect(ownerSiteStatusOf({ visibility: "customer_live" }, "awaiting_review")).toBe("live_unreviewed");
    expect(ownerSiteStatusOf({ visibility: "outreach" }, null)).toBe("public_preview");
    expect(ownerSiteStatusOf({ visibility: "private_draft" }, "awaiting_review")).toBe("awaiting_review");
    expect(ownerSiteStatusOf({ visibility: "private_draft" }, null)).toBe("private_preview");
    expect(ownerSiteStatusOf({ visibility: "offline" }, "approved")).toBe("offline");
    for (const [status, label] of Object.entries(OWNER_SITE_LABEL)) {
      if (status !== "paid_live" && status !== "live_unreviewed") expect(label, status).not.toMatch(/^Paid|(?<!Not )\blive\b/i);
    }
  });

  it("uses the issue's own wording", () => {
    expect(OWNER_SITE_LABEL.paid_live).toBe("Paid site live");
    expect(OWNER_SITE_LABEL.awaiting_review).toBe("Awaiting your review");
  });
});
