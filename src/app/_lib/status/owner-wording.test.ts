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
      if (!["paid_live", "live_unreviewed", "live_past_due", "test_live", "test_live_unreviewed"].includes(status)) expect(label, status).not.toMatch(/^Paid|(?<!Not )\blive\b/i);
    }
  });

  it("uses the issue's own wording", () => {
    expect(OWNER_SITE_LABEL.paid_live).toBe("Paid site live");
    expect(OWNER_SITE_LABEL.awaiting_review).toBe("Awaiting your review");
  });

  it("says who can open a live site and when search engines are told not to list it", () => {
    expect(OWNER_SITE_NOTE.paid_live).toBe("Anyone with the address can open your site, and your plan serves it. Search engines are told not to list it unless we have approved it for indexing.");
    expect(OWNER_SITE_NOTE.live_unreviewed).toBe("Anyone with the address can open your site. Search engines are told not to list it unless we have approved it for indexing. Look over the pages so we know they are right.");
    expect(OWNER_SITE_NOTE.live_past_due).toBe("Anyone with the address can open your site. Search engines are told not to list it unless we have approved it for indexing. Update your card on Plan & domain.");
  });
});

describe("money words (INV-28)", () => {
  it("says Paid only on an active plan; a past-due plan's served site is live but not paid", () => {
    expect(ownerSiteStatusOf({ visibility: "customer_live" }, null, "active")).toBe("paid_live");
    expect(ownerSiteStatusOf({ visibility: "customer_live" }, null, "past_due")).toBe("live_past_due");
    expect(OWNER_SITE_LABEL.live_past_due).not.toMatch(/paid/i);
    expect(OWNER_SITE_NOTE.live_past_due).not.toMatch(/paid/i);
  });
});

describe("test plans (Product GATE on PR #247)", () => {
  it("say Site live (test plan), never Paid", () => {
    expect(ownerSiteStatusOf({ visibility: "customer_live" }, null, "active", false)).toBe("test_live");
    expect(ownerSiteStatusOf({ visibility: "customer_live" }, "awaiting_review", "active", false)).toBe("test_live_unreviewed");
    expect(ownerSiteStatusOf({ visibility: "customer_live" }, null, "active", true)).toBe("paid_live");
    expect(OWNER_SITE_LABEL.test_live).toBe("Site live (test plan)");
    for (const k of ["test_live", "test_live_unreviewed"] as const) {
      expect(OWNER_SITE_LABEL[k]).not.toMatch(/paid/i);
      expect(OWNER_SITE_NOTE[k]).not.toMatch(/paid/i);
    }
  });
});
