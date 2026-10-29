import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { SubscriptionState } from "@/app/_lib/billing/state";
import type { PublishState, PublishStore } from "@/app/_lib/publish/store";
import type { PublishEventRow, TenantDomainRow, TenantStatus } from "@/lib/providers/db/types";
import { KpiTiles } from "@/app/control/ops/_components/dashboard-sections";
import { OPS_NAV } from "@/app/control/ops/_components/ops-nav";
import { ProspectsTable, StatusFilter, bucketCounts, type ProspectListRow } from "@/app/control/ops/prospects/prospects-table";
import type { DashboardView } from "./dashboard";
import type { ProspectRow } from "./prospects";
import {
  domainStatusOf,
  loadSiteStatuses,
  planStatusOf,
  publishFilterOf,
  publishStatusOf,
  summarizeSiteStatuses,
} from "./site-status";

/** Issue #97: publish status, live domain and plan state across the list, and the overview counts. */

const AT = "2026-10-20T12:00:00.000Z";
const state = (status: TenantStatus, publishedAt: string | null = null): PublishState => ({ status, publishedAt });
/** A plan record: a paid state carries TEST mode unless told otherwise, as the store writes it. */
const plan = (s: SubscriptionState, live: boolean | null = s === "none" || s === "claimed" ? null : false) => ({ state: s, live });

function domain(slug: string, d: string, status: TenantDomainRow["status"]): TenantDomainRow {
  return { slug, domain: d, status, records: [], lastCheckedAt: null, verifiedAt: null, createdAt: AT, ssl: null };
}

describe("publishStatusOf", () => {
  it("reads preview as preview", () => {
    expect(publishStatusOf(state("preview"), plan("none"), null)).toEqual({ bucket: "preview", cause: null, publishedAt: null });
  });

  it("reads live only when published and the plan serves", () => {
    expect(publishStatusOf(state("live", AT), plan("active"), null).bucket).toBe("live");
    expect(publishStatusOf(state("live", AT), plan("past_due"), null).bucket).toBe("live");
    expect(publishStatusOf(state("live", AT), plan("canceled"), null)).toEqual({ bucket: "offline", cause: "not served: plan canceled", publishedAt: AT });
    expect(publishStatusOf(state("live", null), plan("active"), null)).toMatchObject({ bucket: "offline", cause: "no publish date" });
  });

  it("reads a paid plan with an unknown mode as offline, as 0035 and 0039 serve nothing then", () => {
    expect(publishStatusOf(state("live", AT), plan("active", true), null).bucket).toBe("live");
    expect(publishStatusOf(state("live", AT), plan("active", null), null)).toEqual({ bucket: "offline", cause: "not served: plan mode unknown", publishedAt: AT });
    expect(publishStatusOf(state("live", AT), plan("past_due", null), null).bucket).toBe("offline");
    expect(publishStatusOf(state("live", AT), plan("active", null), null, { result: "outreach" }).bucket).toBe("offline");
  });

  it("reads an unbought outreach publish as live, and a bought-then-canceled one as offline", () => {
    expect(publishStatusOf(state("live", AT), plan("none"), null, { result: "outreach" })).toEqual({ bucket: "live", cause: "outreach, not bought", publishedAt: AT });
    expect(publishStatusOf(state("live", AT), plan("claimed"), null, { result: "outreach" }).bucket).toBe("live");
    expect(publishStatusOf(state("live", AT), plan("canceled"), null, { result: "outreach" }).bucket).toBe("offline");
    expect(publishStatusOf(state("live", AT), plan("none"), null, null).cause).toBe("not served: plan none");
  });

  it("names the cause of every offline status", () => {
    expect(publishStatusOf(state("paused", AT), plan("none"), { result: "operator_hold" }).cause).toBe("operator hold");
    expect(publishStatusOf(state("paused", AT), plan("none"), { result: "owner_takedown_request" }).cause).toBe("take-down request");
    expect(publishStatusOf(state("paused", AT), plan("active"), null).cause).toBe("paused");
    expect(publishStatusOf(state("publishing"), plan("active"), null).cause).toBe("publish did not finish");
    expect(publishStatusOf(state("closed", AT), plan("canceled"), null).cause).toBe("closed");
    expect(publishStatusOf(state("offboarding", AT), plan("canceled"), { result: "canceled" }).cause).toBe("plan canceled");
    expect(publishStatusOf(state("offboarding", AT), plan("canceled"), null).cause).toBe("offboarding");
  });
});

describe("planStatusOf", () => {
  it("labels TEST and live money from the record, and nothing when unknown", () => {
    expect(planStatusOf({ state: "active", live: false }, "live")).toEqual({ label: "active", mode: "TEST" });
    expect(planStatusOf({ state: "active", live: true }, "live")).toEqual({ label: "active", mode: "live" });
    expect(planStatusOf({ state: "claimed", live: null }, "preview")).toEqual({ label: "claimed", mode: null });
    expect(planStatusOf({ state: "none", live: null }, "preview")).toEqual({ label: "none", mode: null });
  });

  it("reads a paused tenant on an active plan as paused", () => {
    expect(planStatusOf({ state: "active", live: false }, "paused")).toEqual({ label: "paused", mode: "TEST" });
    expect(planStatusOf({ state: "active", live: false }, "paused", { result: "operator_hold" }).label).toBe("active");
    expect(planStatusOf({ state: "past_due", live: true }, "live").label).toBe("past due");
  });
});

describe("domainStatusOf", () => {
  it("separates not modeled, unread, none and a set domain", () => {
    expect(domainStatusOf(null, "a")).toEqual({ kind: "not_modeled" });
    expect(domainStatusOf("unread", "a")).toEqual({ kind: "unread" });
    expect(domainStatusOf([], "a")).toEqual({ kind: "none" });
    expect(domainStatusOf([domain("a", "a.com", "verified")], "a")).toEqual({ kind: "set", domain: "a.com", status: "verified" });
  });
});

function fakeStore(states: Record<string, PublishState>, events: Record<string, PublishEventRow> = {}, fail: string[] = []): PublishStore {
  const no = async () => {
    throw new Error("read only");
  };
  return {
    async state(slug) {
      if (fail.includes(slug)) throw new Error("boom");
      return states[slug] ?? state("preview");
    },
    setState: no,
    recordReview: no,
    latestReview: async () => null,
    logEvent: no,
    async latestEvent(slug) {
      return events[slug] ?? null;
    },
  };
}

describe("loadSiteStatuses", () => {
  it("assembles one status per slug and counts them", async () => {
    const read = await loadSiteStatuses(["a", "b", "c", "d"], undefined, {
      publish: fakeStore(
        { a: state("live", AT), b: state("offboarding", AT), c: state("preview") },
        { b: { slug: "b", action: "unpublish", result: "canceled", actor: "webhook", siteRef: null, rules: [], at: AT } },
        ["d"],
      ),
      subscription: async (slug) => (slug === "a" ? { state: "active", live: false } : slug === "b" ? { state: "canceled", live: false } : { state: "none", live: null }),
      domains: async () => [domain("a", "a-roofing.com", "verified"), domain("c", "c.com", "pending")],
    });
    expect(read.bySlug.get("a")).toEqual({
      publish: { bucket: "live", cause: null, publishedAt: AT },
      plan: { label: "active", mode: "TEST" },
      domain: { kind: "set", domain: "a-roofing.com", status: "verified" },
    });
    expect(read.bySlug.get("b")?.publish).toMatchObject({ bucket: "offline", cause: "plan canceled" });
    expect(read.bySlug.get("d")?.publish.bucket).toBe("unread");
    expect(read.summary).toEqual({ live: 1, offline: 1, preview: 1, unread: 1, domains: { total: 2, verified: 1 }, domainsUnread: false });
  });

  it("reads a failed domain read as unread, not as none", async () => {
    const read = await loadSiteStatuses(["a"], undefined, {
      publish: fakeStore({}),
      subscription: async () => ({ state: "none", live: null }),
      domains: async () => {
        throw new Error("db down");
      },
    });
    expect(read.bySlug.get("a")?.domain).toEqual({ kind: "unread" });
    expect(read.summary.domainsUnread).toBe(true);
    expect(read.summary.domains).toBeNull();
  });
});

describe("publishFilterOf", () => {
  it("accepts the four buckets and ignores anything else", () => {
    expect(publishFilterOf("live")).toBe("live");
    expect(publishFilterOf(["offline", "live"])).toBe("offline");
    expect(publishFilterOf("everything")).toBeNull();
    expect(publishFilterOf(undefined)).toBeNull();
  });
});

describe("the list and the tiles", () => {
  const base: ProspectRow = {
    slug: "a",
    businessName: "A Roofing",
    city: "Holland",
    vertical: null,
    generation: "ready",
    channel: "handoff",
    costUsd: null,
    ms: null,
    qaPassed: true,
    pageCount: 5,
    finishedAt: AT,
    failure: null,
    previewLink: { status: "no_secret" },
    subscriptionState: "active",
    record: "record",
    phoneOnFile: true,
    error: null,
  };

  it("renders publish status with its cause, the domain and the plan mode", () => {
    const rows: ProspectListRow[] = [
      { ...base, site: { publish: { bucket: "offline", cause: "paused", publishedAt: AT }, plan: { label: "paused", mode: "TEST" }, domain: { kind: "set", domain: "a.com", status: "verified" } } },
      { ...base, slug: "b", site: { publish: { bucket: "preview", cause: null, publishedAt: null }, plan: { label: "none", mode: null }, domain: { kind: "none" } } },
    ];
    const html = renderToStaticMarkup(createElement(ProspectsTable, { rows }));
    expect(html).toContain("Publish status");
    expect(html).toContain("offline");
    expect(html).toContain("paused");
    expect(html).toContain("a.com");
    expect(html).toContain("TEST");
    expect(html).toContain(">none<");
    expect(html).not.toMatch(/<form|<button/);

    const filter = renderToStaticMarkup(createElement(StatusFilter, { current: "offline", counts: bucketCounts(rows) }));
    expect(filter).toContain('href="/ops/prospects?status=live"');
    expect(filter).toMatch(/aria-current="page">Offline<span class="ops-count">1</);
  });

  it("shows the live, offline and domain tiles, and not read without a summary", () => {
    const view = {
      overview: { prospects: 2, generatedSites: 1, generationByState: { none: 1, generating: 0, ready: 1, failed: 0 }, subscriptions: 0, subscriptionsByState: { none: 0, claimed: 0, active: 0, past_due: 0, canceled: 0 }, subscriptionsMarkedTest: 0, interestSubmissions: 0, outboxMessages: 0 },
      activeSubscriptions: 0,
      revenue: { modeled: false, activeCount: 0, committedMonthlyTestUsd: 0 },
      outbound: { backend: "files", sentTest: 0, suppressed: 0 },
      stockPending: null,
      ownerPending: null,
      siteStatus: summarizeSiteStatuses([], [domain("a", "a.com", "verified")]),
    } as unknown as DashboardView;
    const html = renderToStaticMarkup(createElement(KpiTiles, { view }));
    expect(html).toContain("Published / live");
    expect(html).toContain("Taken offline");
    expect(html).toContain("Owner domains");
    expect(html).toContain('href="/ops/prospects?status=offline"');

    const bare = renderToStaticMarkup(createElement(KpiTiles, { view: { ...view, siteStatus: undefined } }));
    expect(bare).toContain("not read");
  });

  it("puts Domains, Change requests and Intake in the nav", () => {
    const hrefs = OPS_NAV.map((n) => n.href);
    expect(hrefs).toEqual(expect.arrayContaining(["/ops/domains", "/ops/change-requests", "/ops/intake"]));
  });
});
