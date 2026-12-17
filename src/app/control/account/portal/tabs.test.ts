import { describe, expect, it } from "vitest";
import { isPortalTab, PORTAL_TABS, tabFor, tabHref } from "./tabs";

describe("the portal tabs (issue #172)", () => {
  it("are the six the issue names, in its order", () => {
    expect(PORTAL_TABS.map((t) => t.label)).toEqual(["Overview", "My site", "Requests", "Photos", "Plan & domain", "Help"]);
  });

  it("link Overview to bare /account and every other tab by query", () => {
    expect(tabHref("overview")).toBe("/account");
    expect(tabHref("plan", "cancel")).toBe("/account?tab=plan#cancel");
    expect(tabHref("help", "#export")).toBe("/account?tab=help#export");
  });

  it("honor an explicit tab and refuse anything else", () => {
    expect(tabFor({ tab: "photos" })).toBe("photos");
    expect(isPortalTab("gallery")).toBe(false);
    expect(tabFor({ tab: "gallery" })).toBe("overview");
    expect(tabFor({})).toBe("overview");
  });

  it("send an action's return code to the tab that draws its line", () => {
    expect(tabFor({ change: "sent" })).toBe("requests");
    expect(tabFor({ domain: "connected" })).toBe("plan");
    expect(tabFor({ plan: "changed" })).toBe("plan");
    expect(tabFor({ facts: "confirmed" })).toBe("site");
    expect(tabFor({ publish: "live" })).toBe("site");
    expect(tabFor({ address: "saved" })).toBe("site");
    expect(tabFor({ call: "booked" })).toBe("help");
    expect(tabFor({ gallery: "added" })).toBe("photos");
    expect(tabFor({ locations: "saved" })).toBe("site");
    expect(tabFor({ gbp_sync: "moved" })).toBe("site");
    // An error draws on every tab, so it does not move the owner.
    expect(tabFor({ error: "cancel_failed" })).toBe("overview");
  });
});
