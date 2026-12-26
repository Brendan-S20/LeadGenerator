import { afterEach, describe, expect, it, vi } from "vitest";

/** Issue #41: every line about who approves listing follows the one switch, so none can contradict what the code does. */

const FLAGS = "@/app/control/_components/launch-flags";

async function lines(on: boolean): Promise<Record<string, string>> {
  vi.resetModules();
  vi.doMock(FLAGS, async (importOriginal) => ({ ...(await importOriginal<object>()), PUBLIC_SITES_INDEXABLE: on }));
  const [landing, status, publish, trade, email] = await Promise.all([
    import("@/app/control/_components/landing-copy"),
    import("@/app/_lib/status/model"),
    import("@/app/_lib/publish/copy"),
    import("@/app/control/_components/trade-pages-copy"),
    import("@/app/_lib/ops/preview-link-email"),
  ]);
  return {
    faq: landing.RANKINGS_NOTHING_MOVES,
    paid_live: status.OWNER_SITE_NOTE.paid_live,
    live_unreviewed: status.OWNER_SITE_NOTE.live_unreviewed,
    live_past_due: status.OWNER_SITE_NOTE.live_past_due,
    checkbox: publish.REVIEW_CHECKBOX,
    built: publish.BUILT_SITE_LISTING,
    trade: JSON.stringify(trade),
    email: String(Object.values(email).find((v) => typeof v === "function")),
  };
}

afterEach(() => {
  vi.doUnmock(FLAGS);
  vi.resetModules();
});

describe("listing words", () => {
  it("off: today's approved lines, word for word", async () => {
    const l = await lines(false);
    expect(l.faq).toMatch(/unless we have approved that site for indexing\.$/);
    for (const k of ["paid_live", "live_unreviewed", "live_past_due"]) expect(l[k]).toContain("unless we have approved it for indexing.");
    expect(l.checkbox).toBe("I looked at every page and they are ready to go public.");
    expect(l.built).toBe("Search engines are told not to list the site we build for you.");
    expect(l.trade!.split("Search engines are told not to list the site we build for you. Moving").length - 1).toBe(3);
  });

  it("on: no line still says we approve it, and the box says what it approves", async () => {
    const l = await lines(true);
    for (const [k, line] of Object.entries(l)) expect(line, k).not.toMatch(/we have approved/);
    expect(l.faq).toMatch(/Search engines are told not to list it until you approve it\.$/);
    expect(l.checkbox).toBe("I looked at every page. They are ready to go public, and search engines can list them.");
    expect(l.trade!.split(l.built!).length - 1).toBe(3);
    expect(l.trade).not.toContain("the site we build for you. ");
  });
});
