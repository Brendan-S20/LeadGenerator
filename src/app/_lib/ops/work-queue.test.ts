import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { TakedownRequestRow } from "@/lib/providers/db";
import type { ChangeRequestRow, FactEditRow } from "@/lib/providers/db/types";
import type { AttentionGroup, NeedsAttentionView } from "./dashboard";
import type { OpsChangeRequestRow, OpsDoneChangeRequestRow } from "./change-requests";
import { matchesFilter, parseWorkFilter, workQueue, type WorkQueueInput } from "./work-queue";
import { WorkQueueView } from "@/app/control/ops/work/work-queue-view";
import { FLAGS_OFF } from "@/app/control/ops/_components/ops-nav";
import { endOfEtDay, etStamp } from "./et-time";

/** Issue #171: the Work queue's sources, pins, filters and history. */

const NOW = new Date("2026-11-11T15:00:00.000Z");
const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const empty = (): AttentionGroup => ({ modeled: true, rows: [] });

function attention(partial: Partial<NeedsAttentionView> = {}): NeedsAttentionView {
  return {
    stockPending: empty(),
    ownerPending: empty(),
    qaFailed: empty(),
    lifecycle: empty(),
    rebuiltNotices: empty(),
    ownerLedger: empty(),
    stockTakedown: empty(),
    factCorrections: empty(),
    noPhone: empty(),
    changeRequestsDue: empty(),
    takedownsOverdue: empty(),
    unnotified: empty(),
    total: 0,
    ...partial,
  };
}

function takedown(partial: Partial<TakedownRequestRow>): TakedownRequestRow {
  return {
    scope: "site",
    target: null,
    mediaId: null,
    id: ID(1),
    slug: "willow-test-roofing",
    requesterName: "Test Owner",
    requesterEmail: "owner@example.test",
    relationship: "owner",
    message: null,
    receivedAt: "2026-11-06T15:00:00.000Z",
    resolvedAt: null,
    resolvedBy: null,
    resolution: null,
    ...partial,
  };
}

function request(partial: Partial<ChangeRequestRow>): ChangeRequestRow {
  return {
    id: ID(10),
    slug: "pine-test-locksmith",
    requestedBy: "owner",
    summary: "Change the Saturday hours",
    pagePath: "/",
    detail: null,
    status: "received",
    requestedAt: "2026-11-02T15:00:00.000Z",
    statusChangedAt: null,
    createdAt: "2026-11-02T15:00:00.000Z",
    closedByEditId: null,
    ...partial,
  };
}

const EDIT: FactEditRow = {
  id: ID(90),
  slug: "pine-test-locksmith",
  createdAt: "2026-11-05T15:00:00.000Z",
  operatorName: "Test Operator",
  fields: ["hours"],
  changeRequestId: ID(10),
} as unknown as FactEditRow;

function input(partial: Partial<WorkQueueInput> = {}): WorkQueueInput {
  return {
    now: NOW,
    takedowns: [],
    openChangeRequests: [],
    doneChangeRequests: [],
    needsAttention: attention(),
    names: new Map([
      ["willow-test-roofing", "Willow Test Roofing"],
      ["pine-test-locksmith", "Pine Test Locksmith"],
      ["cedar-test-plumbing", "Cedar Test Plumbing"],
    ]),
    stages: new Map(),
    ...partial,
  };
}

const lateRequest: OpsChangeRequestRow = { request: request({}), tier: "foundation", dueAt: "2026-11-09T15:00:00.000Z", urgency: "late", edits: [EDIT] };
const onTrack: OpsChangeRequestRow = {
  request: request({ id: ID(11), slug: "cedar-test-plumbing", summary: "New van photo", requestedAt: "2026-11-11T09:00:00.000Z" }),
  tier: "growth",
  dueAt: "2026-11-14T09:00:00.000Z",
  urgency: "on_track",
  edits: [],
};

describe("workQueue", () => {
  it("puts an open take-down at the very top with its badge and history, above a late plan obligation", () => {
    const out = workQueue(
      input({
        takedowns: [takedown({ message: "Please take it down." })],
        openChangeRequests: [onTrack, lateRequest],
        needsAttention: attention({ qaFailed: { modeled: true, rows: [{ slug: "cedar-test-plumbing", primary: "x", secondary: "QA failed", at: null, href: "/ops/prospects/cedar-test-plumbing", cli: "" }] } }),
      }),
    );
    const [first, second] = out.tasks;
    expect(first?.pin).toBe("takedown");
    expect(first?.business).toBe("Willow Test Roofing");
    expect(first?.status).toBe("Overdue");
    // Received Friday Nov 6, 10 AM ET: due by the end of Monday Nov 9 ET (#250).
    expect(first?.history.map((h) => h.at)).toEqual(["2026-11-06T15:00:00.000Z", "2026-11-10T04:59:59.999Z"]);
    expect(first?.history[0]?.text).toContain("Received from the owner");
    expect(second?.pin).toBe("late_plan");
    expect(second?.task).toBe("Change request");
    // Received, the edit, then the due date.
    expect(second?.history.map((h) => h.text)).toEqual([
      "Received from the owner, page /.",
      "Fact edit by Test Operator: Hours.",
      "Due: Foundation plan turnaround, counted in business days.",
    ]);
    expect(second?.changeRequest).toEqual({ slug: "pine-test-locksmith", id: ID(10), status: "received", editId: ID(90) });
  });

  it("keeps a resolved take-down out of the open list and in Completed with how it closed", () => {
    const out = workQueue(input({ takedowns: [takedown({ resolvedAt: "2026-11-07T10:00:00.000Z", resolution: "taken_offline", resolvedBy: "operator:x" })] }));
    const task = out.tasks[0]!;
    expect(task.done).toBe(true);
    expect(task.pin).toBeNull();
    expect(task.status).toBe("Taken offline");
    expect(task.history.at(-1)).toEqual({ at: "2026-11-07T10:00:00.000Z", text: "Closed: the site was taken offline." });
    expect(out.counts).toMatchObject({ open: 0, completed: 1 });
  });

  it("lists done change requests in Completed with the edit that closed them", () => {
    const done: OpsDoneChangeRequestRow = { request: request({ status: "done", statusChangedAt: "2026-11-06T12:00:00.000Z", closedByEditId: ID(90) }), closedBy: EDIT };
    const out = workQueue(input({ doneChangeRequests: [done] }));
    expect(out.tasks[0]?.status).toBe("Done");
    expect(out.tasks[0]?.history.map((h) => h.text)).toEqual([
      "Received from the owner, page /.",
      "Fact edit by Test Operator: Hours.",
      "Marked done with that edit.",
    ]);
  });

  it("marks an overdue pause or cancel notice a late plan obligation, and folds stock reviews to one task per subject", () => {
    const out = workQueue(
      input({
        needsAttention: attention({
          lifecycle: { modeled: true, rows: [{ slug: "pine-test-locksmith", primary: "p", secondary: "pause notice owed", at: "2026-11-09T15:00:00.000Z", href: "/ops/businesses/subscriptions", cli: "" }] },
          stockPending: {
            modeled: true,
            rows: [1, 2, 3].map(() => ({ slug: null, primary: "Trades: storm clouds", secondary: "refuse if: people", at: null, href: "/ops/media", cli: "" })),
          },
        }),
      }),
    );
    const notice = out.tasks.find((t) => t.task === "Plan notice owed");
    expect(notice?.pin).toBe("late_plan");
    expect(notice?.business).toBe("Pine Test Locksmith");
    const stock = out.tasks.filter((t) => t.task === "Stock photo review");
    expect(stock).toHaveLength(1);
    expect(stock[0]?.detail).toContain("3 pending");
    expect(stock[0]?.href).toBe("/ops/media?status=pending");
  });

  it("does not list the change request and take-down groups twice", () => {
    const out = workQueue(
      input({
        takedowns: [takedown({})],
        needsAttention: attention({
          takedownsOverdue: { modeled: true, rows: [{ slug: "willow-test-roofing", primary: "x", secondary: "y", at: "2026-11-06T15:00:00.000Z", href: null, cli: "" }] },
          changeRequestsDue: { modeled: true, rows: [{ slug: "pine-test-locksmith", primary: "x", secondary: "y", at: null, href: null, cli: "" }] },
        }),
      }),
    );
    expect(out.tasks).toHaveLength(1);
  });

  it("lists a business awaiting its owner's review as the business's task, under Awaiting customer only", () => {
    const out = workQueue(input({ stages: new Map([["cedar-test-plumbing", "awaiting_business_review"], ["pine-test-locksmith", "active_customer"]]) }));
    expect(out.tasks).toHaveLength(1);
    const task = out.tasks[0]!;
    expect(task.owner).toBe("business");
    expect(matchesFilter(task, "awaiting", NOW)).toBe(true);
    expect(matchesFilter(task, "today", NOW)).toBe(false);
    expect(out.counts).toMatchObject({ awaiting: 1, today: 0, overdue: 0, open: 1 });
  });

  it("says a failed read, never an empty list", () => {
    const out = workQueue(input({ takedowns: null, openChangeRequests: null }));
    expect(out.problems).toHaveLength(2);
    expect(out.problems[0]).toContain("take-down");
  });

  it("filters Today to operator tasks due by the end of today or pinned, and Overdue to past due", () => {
    const out = workQueue(input({ takedowns: [takedown({})], openChangeRequests: [onTrack, lateRequest] }));
    expect(out.counts).toMatchObject({ today: 2, overdue: 2, open: 3 });
  });

  it("parses the filter, defaulting to all open", () => {
    expect(parseWorkFilter("overdue")).toBe("overdue");
    expect(parseWorkFilter(["completed"])).toBe("completed");
    expect(parseWorkFilter("nope")).toBe("open");
    expect(parseWorkFilter(undefined)).toBe("open");
  });
});

describe("WorkQueueView", () => {
  const view = workQueue(input({ takedowns: [takedown({})], openChangeRequests: [lateRequest] }));

  it("draws the six columns, the take-down badge first, history and GET filter links", () => {
    const html = renderToStaticMarkup(createElement(WorkQueueView, { view, filter: "open", now: NOW, write: null, csrf: null, flags: FLAGS_OFF }));
    for (const col of ["Business", "Task", "Priority", "Due", "Assignee", "Status"]) expect(html).toContain(`<span>${col}</span>`);
    expect(html.indexOf("Take-down</span>")).toBeLessThan(html.indexOf("Late plan obligation"));
    expect(html).toContain("History (2)");
    expect(html).toContain('href="/ops/work?filter=overdue"');
    // A read-only session gets no form.
    expect(html).not.toContain("<form");
  });

  it("draws the change request's status form for a write operator, to the allowlisted route", () => {
    const html = renderToStaticMarkup(
      createElement(WorkQueueView, { view, filter: "open", now: NOW, write: { operator: { displayName: "Test Operator" } }, csrf: "tok", flags: FLAGS_OFF }),
    );
    expect(html).toContain('action="/ops/change-requests/act"');
    expect(html).toContain("Mark in progress");
    expect(html).toContain(`Mark done with edit ${ID(90).slice(0, 8)}`);
  });

  it("says what to do when a filter is empty", () => {
    const html = renderToStaticMarkup(createElement(WorkQueueView, { view: workQueue(input()), filter: "completed", now: NOW, write: null, csrf: null, flags: FLAGS_OFF }));
    expect(html).toContain("No completed tasks yet.");
  });
});

describe("Work queue due times in Eastern (GATE review on #245)", () => {
  // 02:30 UTC on Nov 14 is 9:30 PM ET on Nov 13 (EST, UTC-5): past midnight in UTC, not in ET.
  const crossing: OpsChangeRequestRow = {
    request: request({ id: ID(12), slug: "cedar-test-plumbing", summary: "New van photo", requestedAt: "2026-11-11T14:00:00.000Z" }),
    tier: "growth",
    dueAt: "2026-11-14T02:30:00.000Z",
    urgency: "due_soon",
    edits: [],
  };
  const render = (now: Date) =>
    renderToStaticMarkup(createElement(WorkQueueView, { view: workQueue(input({ now, openChangeRequests: [crossing] })), filter: "open", now, write: null, csrf: null, flags: FLAGS_OFF }));

  it("shows the ET date and time, in the Requests inbox format, on an earlier day", () => {
    const html = render(NOW);
    expect(html).toContain("Nov 13, 9:30 PM ET");
    expect(html).not.toContain("UTC");
    expect(html).not.toContain("Nov 14");
  });

  it("decides Today in ET, for the label and the Today filter, before the due time", () => {
    // 6 PM ET on Nov 13, still Nov 13 in UTC; the due time is Nov 14 in UTC.
    const now = new Date("2026-11-13T23:00:00.000Z");
    const out = workQueue(input({ now, openChangeRequests: [crossing] }));
    const task = out.tasks[0];
    expect(task?.overdue).toBe(false);
    expect(task?.status).toBe("Open");
    expect(task?.pin).toBeNull();
    expect(task && matchesFilter(task, "today", now)).toBe(true);
    expect(task && matchesFilter(task, "overdue", now)).toBe(false);
    const html = render(now);
    expect(html).toContain("Today, 9:30 PM ET");
    expect(html).not.toContain(", late");
  });

  it("keeps late and overdue computed on the instant, once the due time has passed", () => {
    // 10 PM ET on Nov 13 is 03:00 UTC on Nov 14: half an hour past due.
    const now = new Date("2026-11-14T03:00:00.000Z");
    const task = workQueue(input({ now, openChangeRequests: [crossing] })).tasks[0];
    expect(task?.overdue).toBe(true);
    expect(task?.status).toBe("Open");
    expect(task?.pin).toBeNull();
    expect(task && matchesFilter(task, "overdue", now)).toBe(true);
    expect(render(now)).toContain("Today, 9:30 PM ET, late");
  });

  it("ends the ET day at local midnight in both seasons", () => {
    expect(new Date(endOfEtDay(new Date("2026-11-13T23:00:00.000Z"))).toISOString()).toBe("2026-11-14T05:00:00.000Z");
    expect(new Date(endOfEtDay(new Date("2026-07-01T03:30:00.000Z"))).toISOString()).toBe("2026-07-01T04:00:00.000Z");
    expect(etStamp("2026-11-16T14:00:00.000Z")).toBe("Nov 16, 9:00 AM ET");
  });
});
