import { describe, expect, it } from "vitest";
import type { AttentionGroup, AttentionRow, NeedsAttentionView } from "./dashboard";
import { etDay } from "./et-time";
import { ACTION_RULES, dueWords, homeActions } from "./home-actions";
import { pipelineOf, pipelineTiles } from "./pipeline";

/** Issue #169: Home's action rows carry a business, a task, a priority, a due time and an owner, overdue first. */

const NOW = new Date("2026-11-11T15:00:00.000Z");
const empty = (): AttentionGroup => ({ modeled: true, rows: [] });
const unmodeled = (): AttentionGroup => ({ modeled: false, rows: [] });

function row(partial: Partial<AttentionRow> & { slug: string | null }): AttentionRow {
  return { primary: partial.slug ?? "stock", secondary: "detail", at: null, href: "/ops/prospects/x", cli: "do it", ...partial };
}

function view(partial: Partial<NeedsAttentionView>): NeedsAttentionView {
  return {
    stockPending: unmodeled(),
    ownerPending: empty(),
    qaFailed: empty(),
    lifecycle: empty(),
    rebuiltNotices: empty(),
    ownerLedger: empty(),
    stockTakedown: empty(),
    factCorrections: empty(),
    noPhone: empty(),
    factsChanged: empty(),
    changeRequestsDue: empty(),
    takedownsOverdue: empty(),
    unnotified: empty(),
    total: 0,
    ...partial,
  };
}

describe("homeActions", () => {
  it("covers every category of the queue with a rule", () => {
    const keys = Object.keys(view({})).filter((k) => k !== "total").sort();
    expect(ACTION_RULES.map((r) => r.key).sort()).toEqual(keys);
  });

  it("sorts overdue first, then now, soon, later, and names the business", () => {
    const names = new Map([["dunmore-roofing", "Dunmore Roofing"], ["brackwell-plumbing", "Brackwell Plumbing"]]);
    const v = view({
      stockPending: { modeled: true, rows: [row({ slug: null, primary: "Roofing: crew on a roof", href: "/ops/media" })] },
      qaFailed: { modeled: true, rows: [row({ slug: "brackwell-plumbing" })] },
      changeRequestsDue: {
        modeled: true,
        rows: [
          row({ slug: "dunmore-roofing", at: "2026-11-13T17:00:00.000Z", secondary: "Due soon: new truck photo", href: "/ops/work" }),
          row({ slug: "brackwell-plumbing", at: "2026-11-09T17:00:00.000Z", secondary: "Late: swap the hero", href: "/ops/work" }),
        ],
      },
      // Received Thursday Nov 5 at 10 AM ET, due by the end of Friday Nov 6 ET (#250), overdue by the 11th.
      takedownsOverdue: { modeled: true, rows: [row({ slug: "harrowgate-pest", at: "2026-11-05T15:00:00.000Z", hrefLabel: "open the business" })] },
      total: 5,
    });
    const out = homeActions(v, NOW, names);
    expect(out.rows.map((r) => [r.business, r.task, r.work.priority, r.work.due, r.overdue])).toEqual([
      ["harrowgate-pest", "Take-down request", "now", "2026-11-07T04:59:59.999Z", true],
      ["Brackwell Plumbing", "Change request", "now", "2026-11-09T17:00:00.000Z", true],
      ["Dunmore Roofing", "Change request", "soon", "2026-11-13T17:00:00.000Z", false],
      ["Brackwell Plumbing", "Generation failed", "soon", null, false],
      ["Roofing: crew on a roof", "Stock photo review", "later", null, false],
    ]);
    expect(out.overdue).toBe(2);
    expect(out.rows[0]?.actionLabel).toBe("Open the business");
    expect(out.rows[1]?.actionLabel).toBe("Open queue");
    expect(out.rows.every((r) => r.work.owner === "operator")).toBe(true);
  });

  it("dates an owner notice 48 hours after the action and a take-down by the end of the next Eastern business day after receipt", () => {
    const v = view({
      unnotified: { modeled: true, rows: [row({ slug: "a", at: "2026-11-09T12:00:00.000Z" })] },
      // Received Monday Nov 9, 7 AM ET: due by the end of Tuesday Nov 10 ET (#250).
      takedownsOverdue: { modeled: true, rows: [row({ slug: "b", at: "2026-11-09T12:00:00.000Z" })] },
      total: 2,
    });
    const out = homeActions(v, NOW);
    expect(out.rows.find((r) => r.slug === "a")?.work.due).toBe("2026-11-11T12:00:00.000Z");
    expect(out.rows.find((r) => r.slug === "b")?.work.due).toBe("2026-11-11T04:59:59.999Z");
    expect(out.overdue).toBe(2);
  });

  it("carries a group's problem and skips an unmodeled group", () => {
    const problem = "The alert email cannot reach you: OPS_ALERT_TO is not set.";
    const out = homeActions(view({ unnotified: { modeled: true, rows: [], problem }, stockPending: unmodeled() }), NOW);
    expect(out.rows).toEqual([]);
    expect(out.problems).toEqual([problem]);
  });

  it("says a due time in words", () => {
    expect(dueWords(null, NOW)).toBe("No due date");
    expect(dueWords("2026-11-11T17:30:00.000Z", NOW)).toBe("Today, 12:30 PM ET");
    expect(dueWords("2026-11-13T09:00:00.000Z", NOW)).toBe("Nov 13, 4:00 AM ET");
    expect(dueWords("not a time", NOW)).toBe("not a time");
  });

  // #248: 02:30 UTC on Nov 14 is 9:30 PM ET on Nov 13 (EST, UTC-5). The day word is
  // decided in Eastern; whether the row is late is still an instant comparison.
  describe("across UTC midnight", () => {
    const DUE = "2026-11-14T02:30:00.000Z";
    // A plan notice is due when its write landed, so the row's due time is DUE itself.
    const notice = (): NeedsAttentionView => view({ lifecycle: { modeled: true, rows: [row({ slug: "harrowgate-pest", at: DUE })] } });

    it("falls on Nov 13 in ET, not Nov 14 as in UTC", () => {
      expect(etDay(Date.parse(DUE))).toBe("2026-11-13");
      expect(new Date(DUE).toISOString().slice(0, 10)).toBe("2026-11-14");
    });

    it("is Today in the evening of Nov 13 ET, even though UTC has moved to Nov 14", () => {
      // 6 PM ET on Nov 13 is 23:00 UTC: the same ET day as the due time.
      const now = new Date("2026-11-13T23:00:00.000Z");
      expect(dueWords(DUE, now)).toBe("Today, 9:30 PM ET");
      // Due in 3.5 hours: not late.
      const out = homeActions(notice(), now);
      expect(out.rows[0]?.work.due).toBe(DUE);
      expect(out.rows[0]?.overdue).toBe(false);
      expect(out.overdue).toBe(0);
    });

    it("is a dated label once the ET day has moved on, though the UTC day has not", () => {
      // 1 AM ET on Nov 14 is 06:00 UTC on Nov 14: the UTC day of the due time, a new ET day.
      const now = new Date("2026-11-14T06:00:00.000Z");
      expect(dueWords(DUE, now)).toBe("Nov 13, 9:30 PM ET");
      // Past the due instant: late, as before.
      const out = homeActions(notice(), now);
      expect(out.rows[0]?.overdue).toBe(true);
      expect(out.rows[0]?.work.priority).toBe("now");
      expect(out.overdue).toBe(1);
    });

    it("is late one second past the instant and not late one second before, whatever the day word", () => {
      const before = new Date(Date.parse(DUE) - 1000);
      const after = new Date(Date.parse(DUE) + 1000);
      expect(homeActions(notice(), before).rows[0]?.overdue).toBe(false);
      expect(homeActions(notice(), after).rows[0]?.overdue).toBe(true);
      expect(dueWords(DUE, before)).toBe("Today, 9:30 PM ET");
      expect(dueWords(DUE, after)).toBe("Today, 9:30 PM ET");
    });
  });
});

describe("pipeline", () => {
  it("counts stages and keeps outreach and paid live sites apart", () => {
    const site = { outreach: 2, customerLive: 1, offline: 1, privateDraft: 3, unread: 0, domains: null, domainsUnread: false };
    const p = pipelineOf(["draft_ready", "draft_ready", "awaiting_business_review", "active_customer", null], site, 4);
    expect(p.byStage.draft_ready).toBe(2);
    expect(p.byStage.awaiting_business_review).toBe(1);
    expect(p.unreadStages).toBe(1);
    expect(pipelineTiles(p).map((t) => [t.label, t.count])).toEqual([
      ["New requests", 4],
      ["Drafts", 2],
      ["Awaiting review", 1],
      ["Outreach sites", 2],
      ["Paid live sites", 1],
      ["Paused or offline", 1],
    ]);
  });

  it("reads null, not zero, when a store could not be read", () => {
    const tiles = pipelineTiles(pipelineOf([], null, null));
    expect(tiles.map((t) => t.count)).toEqual([null, 0, 0, null, null, null]);
  });
});
