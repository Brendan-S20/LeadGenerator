import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { SubscriptionState } from "@/app/_lib/billing/state";
import type { PublishState, PublishStore } from "@/app/_lib/publish/store";
import type { PublishEventRow, TenantDomainRow, TenantStatus } from "@/lib/providers/db/types";
import { KpiTiles } from "@/app/control/ops/_components/dashboard-sections";
import { MOVED, navPages } from "@/app/control/ops/_components/ops-nav";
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
  type PublishBucket as PublishBucketOf,
} from "./site-status";

/**
 * Issue #97: site status, owner domain and plan state across the list, and the
 * overview counts. Issue #168: the words are the status model's, so an
 * outreach site and a customer-approved live site are never one bucket, and
 * the plan column is the billing dimension with its own Test marker.
 */

const AT = "2026-10-20T12:00:00.000Z";
const state = (status: TenantStatus, publishedAt: string | null = null): PublishState => ({ status, publishedAt });
/** A plan record: a paid state carries TEST mode unless told otherwise, as the store writes it. */
const plan = (s: SubscriptionState, live: boolean | null = s === "none" || s === "claimed" ? null : false) => ({ state: s, live });

function domain(slug: string, d: string, status: TenantDomainRow["status"]): TenantDomainRow {
  return { slug, domain: d, status, records: [], lastCheckedAt: null, verifiedAt: null, createdAt: AT, ssl: null };
}

describe("publishStatusOf", () => {
  it("reads preview as a private draft", () => {
    expect(publishStatusOf(state("preview"), plan("none"), null)).toEqual({
      bucket: "private_draft",
      visibility: "private_draft",
      cause: null,
      publishedAt: null,
      tenantStatus: "preview",
      lastUnpublishResult: null,
    });
  });

  it("reads customer live only when published and a paid plan serves", () => {
    expect(publishStatusOf(state("live", AT), plan("active"), null).bucket).toBe("customer_live");
    expect(publishStatusOf(state("live", AT), plan("past_due"), null).bucket).toBe("customer_live");
    expect(publishStatusOf(state("live", AT), plan("canceled"), null)).toMatchObject({ bucket: "offline", cause: "not served: plan canceled", publishedAt: AT });
    expect(publishStatusOf(state("live", null), plan("active"), null)).toMatchObject({ bucket: "offline", cause: "no publish date" });
  });

  it("reads a paid plan with an unknown mode as offline, as 0035 and 0039 serve nothing then", () => {
    expect(publishStatusOf(state("live", AT), plan("active", true), null).bucket).toBe("customer_live");
    expect(publishStatusOf(state("live", AT), plan("active", null), null)).toMatchObject({ bucket: "offline", cause: "not served: plan mode unknown", publishedAt: AT });
    expect(publishStatusOf(state("live", AT), plan("past_due", null), null).bucket).toBe("offline");
    expect(publishStatusOf(state("live", AT), plan("active", null), null, { result: "outreach" }).bucket).toBe("offline");
  });

  it("reads an unbought outreach publish as an outreach site, never customer live, and a bought-then-canceled one as offline", () => {
    expect(publishStatusOf(state("live", AT), plan("none"), null, { result: "outreach" })).toMatchObject({ bucket: "outreach", cause: "not bought", publishedAt: AT });
    expect(publishStatusOf(state("live", AT), plan("claimed"), null, { result: "outreach" }).bucket).toBe("outreach");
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
  it("marks test and live money from the record, and nothing when unknown", () => {
    expect(planStatusOf({ state: "active", live: false }, "live")).toEqual({ status: "active", test: true, mode: "test", paused: false });
    expect(planStatusOf({ state: "active", live: true }, "live")).toEqual({ status: "active", test: false, mode: "live", paused: false });
    expect(planStatusOf({ state: "claimed", live: null }, "preview")).toEqual({ status: "checkout_pending", test: false, mode: null, paused: false });
    expect(planStatusOf({ state: "none", live: null }, "preview")).toEqual({ status: "no_plan", test: false, mode: null, paused: false });
  });

  it("reads a paused tenant on an active plan as collection paused", () => {
    expect(planStatusOf({ state: "active", live: false }, "paused")).toMatchObject({ status: "active", paused: true, mode: "test" });
    expect(planStatusOf({ state: "active", live: false }, "paused", { result: "operator_hold" }).paused).toBe(false);
    expect(planStatusOf({ state: "past_due", live: true }, "live").status).toBe("past_due");
  });
});

describe("domainStatusOf", () => {
  it("separates not modeled, unread, none and a set domain", () => {
    expect(domainStatusOf(null, "a")).toEqual({ kind: "not_modeled" });
    expect(domainStatusOf("unread", "a")).toEqual({ kind: "unread" });
    expect(domainStatusOf([], "a")).toEqual({ kind: "none" });
    expect(domainStatusOf([domain("a", "a.com", "verified")], "a")).toEqual({ kind: "set", domain: "a.com", status: "verified", ssl: null });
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
      publish: { bucket: "customer_live", visibility: "customer_live", cause: null, publishedAt: AT, tenantStatus: "live", lastUnpublishResult: null },
      plan: { status: "active", test: true, mode: "test", paused: false },
      domain: { kind: "set", domain: "a-roofing.com", status: "verified", ssl: null },
    });
    expect(read.bySlug.get("b")?.publish).toMatchObject({ bucket: "offline", cause: "plan canceled", lastUnpublishResult: "canceled" });
    expect(read.bySlug.get("d")?.publish.bucket).toBe("unread");
    expect(read.bySlug.get("d")?.plan.status).toBe("unread");
    expect(read.summary).toEqual({ outreach: 0, customerLive: 1, offline: 1, privateDraft: 1, unread: 1, domains: { total: 2, verified: 1 }, domainsUnread: false });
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
  it("accepts the five buckets and ignores anything else, the retired live and preview included", () => {
    expect(publishFilterOf("outreach")).toBe("outreach");
    expect(publishFilterOf("customer_live")).toBe("customer_live");
    expect(publishFilterOf("private_draft")).toBe("private_draft");
    expect(publishFilterOf(["offline", "outreach"])).toBe("offline");
    expect(publishFilterOf("live")).toBeNull();
    expect(publishFilterOf("preview")).toBeNull();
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

  const publish = (bucket: Exclude<PublishBucketOf, "unread">, cause: string | null, publishedAt: string | null, tenantStatus: TenantStatus, lastUnpublishResult: string | null = null) =>
    ({ bucket, visibility: bucket, cause, publishedAt, tenantStatus, lastUnpublishResult }) as const;

  it("renders the stage, the site with its note, the billing words with the Test marker, and the domain", () => {
    const rows: ProspectListRow[] = [
      {
        ...base,
        stage: "paused_or_canceled",
        site: {
          publish: publish("offline", "paused", AT, "paused", "paused"),
          plan: { status: "active", test: true, mode: "test", paused: true },
          domain: { kind: "set", domain: "a.com", status: "verified", ssl: "issued" },
        },
      },
      {
        ...base,
        slug: "b",
        subscriptionState: "none",
        stage: "draft_ready",
        site: { publish: publish("private_draft", null, null, "preview"), plan: { status: "no_plan", test: false, mode: null, paused: false }, domain: { kind: "none" } },
      },
    ];
    const html = renderToStaticMarkup(createElement(ProspectsTable, { rows }));
    expect(html).toContain(">Stage<");
    expect(html).toContain(">Site<");
    expect(html).toContain(">Billing<");
    expect(html).toContain("Paused or canceled");
    expect(html).toContain("Offline");
    expect(html).toContain("Active, collection paused (Test)");
    expect(html).toContain("Private draft");
    expect(html).toContain("Draft ready");
    expect(html).toContain("No plan");
    expect(html).toContain("a.com");
    expect(html).toContain(">none<");
    expect(html).not.toMatch(/<form|<button/);

    const filter = renderToStaticMarkup(createElement(StatusFilter, { current: "offline", counts: bucketCounts(rows) }));
    expect(filter).toContain('href="/ops/businesses?status=outreach"');
    expect(filter).toContain('href="/ops/businesses?status=customer_live"');
    expect(filter).not.toContain("status=live");
    expect(filter).toMatch(/aria-current="page">Offline<span class="ops-count">1</);
  });

  it("issue #168: an outreach site with no subscription never reads as Live or Paid on the list", () => {
    const rows: ProspectListRow[] = [
      {
        ...base,
        subscriptionState: "none",
        stage: "draft_ready",
        site: { publish: publish("outreach", "not bought", AT, "live"), plan: { status: "no_plan", test: false, mode: null, paused: false }, domain: { kind: "none" } },
      },
    ];
    const html = renderToStaticMarkup(createElement(ProspectsTable, { rows }));
    const cells = html.match(/<td[^>]*>.*?<\/td>/g) ?? [];
    expect(cells.length).toBeGreaterThan(3);
    // The stage, site and billing cells, after the slug.
    const status = cells.slice(1, 4).join(" ");
    expect(status).toContain("Outreach site");
    expect(status).toContain("public, with the unreviewed notice; not bought");
    expect(status).toContain("No plan");
    expect(status).not.toMatch(/\blive\b/i);
    expect(status).not.toMatch(/\bpaid\b/i);
  });

  it("counts outreach and customer sites apart on the tiles, and not read without a summary", () => {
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
    expect(html).not.toContain("Published / live");
    expect(html).toContain("Outreach sites");
    expect(html).toContain("Customer-approved live sites");
    expect(html).toContain("Taken offline");
    expect(html).toContain("Owner domains");
    expect(html).toContain('href="/ops/businesses?status=outreach"');
    expect(html).toContain('href="/ops/businesses?status=customer_live"');
    expect(html).toContain('href="/ops/businesses?status=offline"');

    const bare = renderToStaticMarkup(createElement(KpiTiles, { view: { ...view, siteStatus: undefined } }));
    expect(bare).toContain("not read");
  });

  it("keeps Domains, Change requests and Intake reachable under their destinations, with the old paths redirecting", () => {
    const hrefs = navPages().map((n) => n.href);
    expect(hrefs).toEqual(expect.arrayContaining(["/ops/businesses/domains", "/ops/work", "/ops/requests"]));
    expect([MOVED["/ops/domains"], MOVED["/ops/change-requests"], MOVED["/ops/intake"]]).toEqual(["/ops/businesses/domains", "/ops/work", "/ops/requests"]);
  });
});
