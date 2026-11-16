import { describe, expect, it } from "vitest";
import type { HomeAction } from "./home-actions";
import type { ProspectRow } from "./prospects";
import type { SiteStatus } from "./site-status";
import { activityOf } from "./business-activity";
import { applyBusinessFilters, businessFiltersOf, filterHref, nextActionOf, recordHref, updatedOf, type BusinessListRow } from "./business-list";
import { fromIntake, triageByKey, inboxRows } from "./request-inbox";
import type { StoredIntake } from "@/app/_lib/intake/store";

/** Issue #170: the Businesses list's filters and next action, and the record's Activity trail. Made-up TEST data. */

const prospect = (slug: string, patch: Partial<ProspectRow> = {}): ProspectRow => ({
  slug,
  businessName: `Test ${slug}`,
  city: "Holland",
  vertical: null,
  generation: "ready",
  channel: null,
  costUsd: null,
  ms: null,
  qaPassed: true,
  pageCount: 4,
  finishedAt: "2026-11-10T12:00:00.000Z",
  failure: null,
  previewLink: { status: "no_secret" },
  subscriptionState: "none",
  phoneOnFile: true,
  record: "record",
  error: null,
  ...patch,
});

const site = (bucket: "private_draft" | "outreach" | "customer_live" | "offline", plan: "no_plan" | "active" = "no_plan"): SiteStatus => ({
  publish: { bucket, visibility: bucket, cause: null, publishedAt: bucket === "private_draft" ? null : "2026-11-12T12:00:00.000Z", tenantStatus: "live", lastUnpublishResult: null },
  plan: { status: plan, test: false, mode: null, paused: false },
  domain: { kind: "none" },
} as unknown as SiteStatus);

const task = (overdue: boolean): HomeAction =>
  ({ key: "k", group: "changeRequestsDue", business: "x", slug: "a", task: "Change request", detail: "", work: { type: "Change request", owner: "operator", due: null, priority: "soon", done: false }, overdue, href: "/ops/work", actionLabel: "Open queue", cli: "" }) as HomeAction;

const ROWS: BusinessListRow[] = [
  { prospect: prospect("a"), site: site("outreach"), stage: "draft_ready", tasks: [task(true)] },
  { prospect: prospect("b"), site: site("private_draft"), stage: "draft_ready", tasks: [] },
  { prospect: prospect("c", { generation: "none", finishedAt: null }), site: site("private_draft"), stage: "researching", tasks: [] },
  { prospect: prospect("d", { subscriptionState: "active" }), site: site("customer_live", "active"), stage: "active_customer", tasks: [] },
];

describe("the next action", () => {
  it("is the most urgent open task first, then what the stage waits on, on the right tab", () => {
    expect(nextActionOf(ROWS[0]!)).toEqual({ label: "Change request", href: "/ops/work", late: true });
    expect(nextActionOf(ROWS[1]!)).toEqual({ label: "Review the draft site", href: "/ops/prospects/b?tab=site", late: false });
    expect(nextActionOf(ROWS[2]!)).toEqual({ label: "Build the draft site", href: "/ops/prospects/c?tab=site", late: false });
    expect(nextActionOf(ROWS[3]!).label).toBe("Nothing due");
    expect(nextActionOf({ ...ROWS[1]!, prospect: prospect("b", { generation: "failed" }) }).label).toBe("Fix the failed build");
    expect(nextActionOf({ ...ROWS[1]!, prospect: prospect("b", { phoneOnFile: false }) }).href).toBe(recordHref("b", "facts"));
  });

  it("updated is the latest dated change", () => {
    expect(updatedOf(ROWS[0]!)).toBe("2026-11-12T12:00:00.000Z");
    expect(updatedOf(ROWS[2]!)).toBeNull();
  });
});

describe("filters", () => {
  it("reads stage, site (and #97's status), billing, tasks due and the detail view; nonsense is no filter", () => {
    expect(businessFiltersOf({ stage: "draft_ready", site: "outreach", billing: "active", due: "1", view: "detail" })).toEqual({
      stage: "draft_ready", site: "outreach", billing: "active", due: true, detail: true,
    });
    expect(businessFiltersOf({ status: "customer_live" }).site).toBe("customer_live");
    expect(businessFiltersOf({ stage: "<x>", site: "x", billing: ["active"] })).toEqual({ stage: null, site: null, billing: null, due: false, detail: false });
  });

  it("combine, and a filter link keeps the others", () => {
    const f = businessFiltersOf({ stage: "draft_ready" });
    expect(applyBusinessFilters(ROWS, f).map((r) => r.prospect.slug)).toEqual(["a", "b"]);
    expect(applyBusinessFilters(ROWS, { ...f, site: "private_draft" }).map((r) => r.prospect.slug)).toEqual(["b"]);
    expect(applyBusinessFilters(ROWS, businessFiltersOf({ due: "1" })).map((r) => r.prospect.slug)).toEqual(["a"]);
    expect(applyBusinessFilters(ROWS, businessFiltersOf({ billing: "active" })).map((r) => r.prospect.slug)).toEqual(["d"]);
    expect(filterHref(f, { site: "outreach" })).toBe("/ops/businesses?stage=draft_ready&site=outreach");
    expect(filterHref(f, { stage: null })).toBe("/ops/businesses");
  });
});

describe("the Activity trail", () => {
  it("merges the logs newest first, names what it could not read, and carries the request's history after a link", () => {
    const req = { id: "r1", error: null, submittedAt: "2026-11-01T10:00:00.000Z", businessName: "Test a", trade: "plumbing", website: null, ownerName: "O", email: "o@x.test", phone: "6165550100", acceptsTexts: false, city: "Holland", state: "MI", towns: [], services: ["x"], hours: null, emergency: null, license: null, notes: null, consentEmail: true } as unknown as StoredIntake;
    const triage = triageByKey([
      { action: "request.research", target: "start:r1", detail: { by: "Ann" }, at: "2026-11-02T10:00:00.000Z" },
      { action: "request.link", target: "start:r1", detail: { by: "Ann", slug: "test-a" }, at: "2026-11-03T10:00:00.000Z" },
    ]);
    const rows = inboxRows([fromIntake(req)], triage, [], new Date("2026-11-16T00:00:00.000Z"));
    const { entries, unread } = activityOf({
      ledger: [{ action: "site.publish", target: "a", detail: null, at: "2026-11-12T12:00:00.000Z" }, { action: "stock.approve", target: "a", detail: null, at: "2026-11-12T13:00:00.000Z" }],
      requests: rows,
      factEdits: null,
      photoActions: [],
      lastPublish: null,
      generation: { finishedAt: "2026-11-10T12:00:00.000Z", failedAt: null },
      plan: { claimedAt: null, startedAt: null, canceledAt: null },
    });
    expect(entries.map((e) => e.what)).toEqual(["Published", "Site build finished", "Request linked to this business", "Request taken for research", "Start request received"]);
    expect(entries[2]?.by).toBe("Ann");
    expect(unread).toEqual(["the fact edit history"]);
  });
});
