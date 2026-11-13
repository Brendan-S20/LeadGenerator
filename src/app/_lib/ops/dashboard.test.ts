import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { collectDashboard } from "./dashboard";
import {
  makeOpsFixture,
  writeOutboxMessage,
  writeProspect,
  writeSite,
  writeSiteFailure,
  writeSubscription,
  type OpsFixture,
} from "./testing";
import type { PendingUploadsView } from "./uploads";
import type { StockLibraryView } from "./stock";
import type { SitePhotoActionRow } from "@/lib/providers/db/types";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { NeedsAttention } from "@/app/control/ops/_components/dashboard-sections";
import type { LedgerRow, LifecycleLedger } from "./customer-write";

/**
 * The rebuilt Overview's loader. The store-backed figures come from the ops
 * fixture; the photo library, owner uploads and action_log reads are injected,
 * so this proves the assembly (KPIs, needs-attention, activity) in files mode
 * without a live database or a photo state file.
 */

let fixture: OpsFixture;
const NOW = new Date("2026-09-26T12:00:00.000Z");

beforeEach(async () => {
  fixture = makeOpsFixture();
});

afterEach(() => {
  fixture.cleanup();
});

const emptyStock = (): StockLibraryView => ({ state: "files", providerLink: { label: "Pexels", url: "https://pexels.com" } });
const emptyUploads = (): PendingUploadsView => ({ state: "not_wired" });

function stockReady(): StockLibraryView {
  const photo = (id: string, status: string) => ({ id, status, pack: "roofing", subjectId: "sky" }) as never;
  return {
    state: "ready",
    providerLink: { label: "Pexels", url: "https://pexels.com" },
    counts: { pending: 2, approved: 1, rejected: 0, withdrawn: 0 },
    total: 3,
    packs: [
      {
        pack: "roofing" as never,
        label: "Roofing",
        examples: ["roofers"],
        subjects: [
          {
            id: "sky",
            query: "overcast sky",
            alt: "an overcast sky",
            rejectIf: "any building or person",
            photos: [photo("stk_1", "pending"), photo("stk_2", "pending"), photo("stk_3", "approved")],
          },
        ],
      },
    ],
    offList: [],
  };
}

function uploadsReady(): PendingUploadsView {
  return {
    state: "ready",
    backend: "files",
    total: 1,
    tenants: [
      {
        slug: "a-ready",
        photos: [
          {
            slug: "a-ready",
            mediaId: "med_1",
            slot: "hero",
            width: 1600,
            height: 1200,
            bytes: 12345,
            reviewStatus: "pending",
            photoRequestId: "req_1",
            createdAt: "2026-09-26T09:00:00.000Z",
          },
        ],
      },
    ],
  };
}

function action(slug: string, id: string, performedAt: string, notifiedAt: string | null): SitePhotoActionRow {
  return {
    id,
    tenantId: "t1",
    slug,
    consentGrantId: "grant_1",
    class: "site_photos",
    action: "site_photos.promote",
    target: null,
    payload: {},
    performedAt,
    notifiedAt,
  };
}

async function seed(f: OpsFixture): Promise<void> {
  await writeProspect(f.roots, "a-ready");
  await writeSite(f.roots, "a-ready");
  await writeProspect(f.roots, "b-failed");
  await writeSiteFailure(f.roots, "b-failed", "QA gate failed: unsourced claim");
  await writeProspect(f.roots, "c-none");
  await writeSubscription(f.roots, { slug: "a-ready", state: "active", tier: "growth", activeSessionId: "cs_test_1" });
  writeOutboxMessage(
    f.roots,
    { to: "owner@testbed.example", replyTo: "support@customerready.example", template: "magic_link", data: { businessName: "Alpha", linkUrl: "https://app.example/x?t=secret", expiresAt: NOW, subject: "Your CustomerReady sign-in link", text: `Sign in:\n\n${"https://app.example/x?t=secret"}` } },
    "2026-09-26T10:00:00.000Z",
    "aaaaaaaa",
  );
}

describe("collectDashboard", () => {
  it("carries the KPI figures from the stores, revenue labeled not modeled", async () => {
    await seed(fixture);
    const view = await collectDashboard(fixture.roots, {
      backend: "files",
      stockLibrary: () => Promise.resolve(emptyStock()),
      uploads: () => Promise.resolve(emptyUploads()),
      siteActionsFor: () => Promise.resolve([]),
      outbound: { outboundOutboxDir: `${fixture.dir}/none`, suppressionRoot: { suppressionRoot: `${fixture.dir}/none` } },
      now: () => NOW,
    });

    expect(view.overview.prospects).toBe(3);
    expect(view.overview.generatedSites).toBe(1);
    expect(view.activeSubscriptions).toBe(1);
    expect(view.revenue.modeled).toBe(false);
    expect(view.revenue.activeCount).toBe(1);
    expect(view.outbound).toEqual({ backend: "files", sentTest: 0, suppressed: 0 });
  });

  it("counts photos pending from the injected library and uploads", async () => {
    await seed(fixture);
    const view = await collectDashboard(fixture.roots, {
      backend: "files",
      stockLibrary: () => Promise.resolve(stockReady()),
      uploads: () => Promise.resolve(uploadsReady()),
      siteActionsFor: () => Promise.resolve([]),
      now: () => NOW,
    });
    expect(view.stockPending).toBe(2);
    expect(view.ownerPending).toBe(1);
    expect(view.needsAttention.stockPending.rows).toHaveLength(2);
    expect(view.needsAttention.ownerPending.rows).toHaveLength(1);
    expect(view.needsAttention.stockPending.rows[0]?.cli).toContain("npm run stock -- approve stk_1");
  });

  it("surfaces qa_failed generations in the needs-attention queue", async () => {
    await seed(fixture);
    const view = await collectDashboard(fixture.roots, {
      backend: "files",
      stockLibrary: () => Promise.resolve(emptyStock()),
      uploads: () => Promise.resolve(emptyUploads()),
      siteActionsFor: () => Promise.resolve([]),
      now: () => NOW,
    });
    expect(view.needsAttention.qaFailed.rows).toHaveLength(1);
    expect(view.needsAttention.qaFailed.rows[0]?.slug).toBe("b-failed");
    expect(view.needsAttention.qaFailed.rows[0]?.secondary).toContain("unsourced claim");
  });

  it("flags only action_log rows unnotified past 36 hours (INV-2)", async () => {
    await seed(fixture);
    const actions: Record<string, SitePhotoActionRow[]> = {
      "a-ready": [
        action("a-ready", "act_old", "2026-09-24T00:00:00.000Z", null), // ~60h old, unnotified -> flagged
        action("a-ready", "act_recent", "2026-09-26T06:00:00.000Z", null), // 6h old -> not yet
        action("a-ready", "act_done", "2026-09-20T00:00:00.000Z", "2026-09-20T01:00:00.000Z"), // notified -> never
      ],
    };
    const view = await collectDashboard(fixture.roots, {
      backend: "files",
      stockLibrary: () => Promise.resolve(emptyStock()),
      uploads: () => Promise.resolve(emptyUploads()),
      siteActionsFor: (slug) => Promise.resolve(actions[slug] ?? []),
      now: () => NOW,
    });
    expect(view.needsAttention.unnotified.rows).toHaveLength(1);
    expect(view.needsAttention.unnotified.rows[0]?.secondary).toContain("unnotified");
    expect(view.needsAttention.unnotified.rows[0]?.at).toBe("2026-09-24T00:00:00.000Z");
  });

  it("builds a newest-first activity feed across generations, actions and email", async () => {
    await seed(fixture);
    const view = await collectDashboard(fixture.roots, {
      backend: "files",
      stockLibrary: () => Promise.resolve(emptyStock()),
      uploads: () => Promise.resolve(emptyUploads()),
      siteActionsFor: (slug) =>
        Promise.resolve(slug === "a-ready" ? [action("a-ready", "act_1", "2026-09-26T11:00:00.000Z", null)] : []),
      now: () => NOW,
    });
    const kinds = view.activity.map((a) => a.kind);
    expect(kinds).toContain("generation");
    expect(kinds).toContain("generation_failed");
    expect(kinds).toContain("owner_action");
    expect(kinds).toContain("email");
    // Newest first: the 11:00 action precedes the 10:00 email.
    const ats = view.activity.map((a) => a.at);
    expect([...ats]).toEqual([...ats].sort((x, y) => y.localeCompare(x)));
  });

  it("marks not-yet-modeled metrics rather than reporting zero", async () => {
    await seed(fixture);
    const view = await collectDashboard(fixture.roots, {
      backend: "files",
      stockLibrary: () => Promise.resolve(emptyStock()),
      uploads: () => Promise.resolve(emptyUploads()),
      siteActionsFor: () => Promise.resolve([]),
      now: () => NOW,
    });
    expect(view.stockPending).toBeNull(); // no library in files mode
    expect(view.needsAttention.stockPending.modeled).toBe(false);
    expect(view.needsAttention.ownerPending.modeled).toBe(false);
  });
});

describe("needs-attention, sprint ff wave 3: lifecycle and rebuild notices owed, and the 36-hour check's visibility (O5)", () => {
  const READY = { OPS_ALERT_TO: "alerts@thenorth.example", CRON_SECRET: "s".repeat(32) };
  const ledgerOf = (rows: LedgerRow[]): LifecycleLedger => ({
    list: async ({ actions, target }) => rows.filter((r) => actions.includes(r.action) && (target === undefined || r.target === target)),
  });
  const base = {
    backend: "files" as const,
    stockLibrary: () => Promise.resolve(emptyStock()),
    uploads: () => Promise.resolve(emptyUploads()),
    siteActionsFor: () => Promise.resolve([] as SitePhotoActionRow[]),
    now: () => NOW,
    env: READY,
    alertSender: () => ({}),
  };
  const rows: LedgerRow[] = [
    {
      action: "subscription.pause",
      target: "a-ready",
      at: "2026-09-26T09:00:00.000Z",
      detail: { kind: "pause", reason: "customer_request", resumesAt: null, confirmedAt: "2026-09-26T09:00:00.000Z", billing: "test", notice: "send_failed" },
    },
    {
      action: "site.regenerate",
      target: "a-ready",
      at: "2026-09-26T10:00:00.000Z",
      detail: { slug: "a-ready", outcome: "promoted", claimed: true, notice: "failed:SmtpError", ref: "ref-live", rebuiltAt: "2026-09-26T10:00:00.000Z" },
    },
    {
      action: "site.regenerate",
      target: "b-failed",
      at: "2026-09-26T08:00:00.000Z",
      detail: { slug: "b-failed", outcome: "promoted", claimed: true, notice: "failed:EmailError", ref: "ref-old", rebuiltAt: "2026-09-26T08:00:00.000Z" },
    },
  ];

  it("lists the owed pause notice (lifecycleNeedsAttention) and each failed site_rebuilt, re-sendable only while live", async () => {
    await seed(fixture);
    const view = await collectDashboard(fixture.roots, {
      ...base,
      ledger: () => ledgerOf(rows),
      servedRef: async (slug) => (slug === "a-ready" ? "ref-live" : "ref-newer"),
    });
    const life = view.needsAttention.lifecycle;
    expect(life?.modeled).toBe(true);
    expect(life?.rows).toMatchObject([{ slug: "a-ready", secondary: "pause notice owed (send_failed)", href: "/ops/businesses/subscriptions" }]);
    const rebuilt = view.needsAttention.rebuiltNotices?.rows ?? [];
    expect(rebuilt.map((r) => r.slug)).toEqual(["b-failed", "a-ready"]);
    expect(rebuilt[1]).toMatchObject({ href: "/ops/generation/confirm?action=resend_notice&slug=a-ready", hrefLabel: "re-send" });
    expect(rebuilt[1]?.secondary).toContain("still live");
    expect(rebuilt[0]).toMatchObject({ href: "/ops/prospects/b-failed", hrefLabel: "open" });
    expect(rebuilt[0]?.secondary).toContain("no longer live");
    expect(view.needsAttention.total).toBeGreaterThanOrEqual(3);

    const html = renderToStaticMarkup(createElement(NeedsAttention, { view }));
    expect(html).toContain("Plan notices owed");
    expect(html).toContain("Rebuild notices owed");
    expect(html).toContain('href="/ops/generation/confirm?action=resend_notice&amp;slug=a-ready"');
    expect(html).not.toContain("<form");
  });

  it("INV-29 P3 SR6: a stock takedown whose re-dress or notice has not succeeded lists by slug and photo, counts in the total, and renders with no form", async () => {
    await seed(fixture);
    const PHOTO = "5b0a7c1e-2d3f-4a5b-8c6d-7e8f9a0b1c2d";
    const takedown: LedgerRow = {
      action: "stock.withdraw",
      target: PHOTO,
      at: "2026-09-28T15:00:00.000Z",
      detail: {
        reason: "rights_request",
        tenants: 3,
        redress: { "a-ready": "promoted", "b-failed": "qa_failed", "c-done": "promoted" },
        notices: { "a-ready": "unsent:notice_unapproved", "c-done": "sent" },
        positions: { "a-ready": "tr-home-faq", "c-done": "tr-home-faq" },
      },
    };
    const without = await collectDashboard(fixture.roots, { ...base, ledger: () => ledgerOf(rows) });
    const view = await collectDashboard(fixture.roots, { ...base, ledger: () => ledgerOf([...rows, takedown]) });
    const group = view.needsAttention.stockTakedown;
    expect(group.modeled).toBe(true);
    expect(group.rows.map((r) => [r.primary, r.secondary])).toEqual([
      ["a-ready", "stock photo 5b0a7c1e came off the site; customer email not sent (unsent:notice_unapproved)"],
      ["b-failed", "stock photo 5b0a7c1e withdrawn; site not rebuilt without it (qa_failed)"],
    ]);
    expect(group.rows[0]).toMatchObject({ href: "/ops/prospects/a-ready", cli: `npm run stock:redress -- ${PHOTO} --operator "First Last"` });
    expect(view.needsAttention.total).toBe(without.needsAttention.total + 2);
    const html = renderToStaticMarkup(createElement(NeedsAttention, { view }));
    expect(html).toContain("Stock takedowns not finished");
    expect(html).not.toContain("<form");
  });

  it("without a ledger (files mode) both groups say not modeled, never zero", async () => {
    await seed(fixture);
    const view = await collectDashboard(fixture.roots, { ...base, ledger: () => null });
    expect(view.needsAttention.lifecycle).toEqual({ modeled: false, rows: [] });
    expect(view.needsAttention.rebuiltNotices).toEqual({ modeled: false, rows: [] });
    expect(view.needsAttention.stockTakedown).toEqual({ modeled: false, rows: [] });
  });

  it("O5: a failed check shows as a problem, not as zero late rows", async () => {
    await seed(fixture);
    const view = await collectDashboard(fixture.roots, {
      ...base,
      ledger: () => null,
      unnotified: async () => Promise.reject(Object.assign(new Error("x"), { name: "DbError", kind: "upstream" })),
    });
    expect(view.needsAttention.unnotified.rows).toEqual([]);
    expect(view.needsAttention.unnotified.problem).toContain("The unnotified check failed (DbError.upstream)");
    const html = renderToStaticMarkup(createElement(NeedsAttention, { view }));
    expect(html).toContain('role="alert"');
    expect(html).not.toContain("Nothing waiting.</p></section>");
  });

  it("O5: when the alert cannot send, the late rows say they reach the operator only here", async () => {
    await seed(fixture);
    const late: SitePhotoActionRow = {
      id: "act_old",
      tenantId: "t",
      slug: "a-ready",
      consentGrantId: "g",
      class: "site_photos",
      action: "site_photos.promote",
      target: null,
      payload: {},
      performedAt: "2026-09-24T00:00:00.000Z",
      notifiedAt: null,
    };
    const view = await collectDashboard(fixture.roots, {
      ...base,
      ledger: () => null,
      siteActionsFor: (slug) => Promise.resolve(slug === "a-ready" ? [late] : []),
      env: { CRON_SECRET: "s".repeat(32) },
      alertSender: () => null,
    });
    expect(view.needsAttention.unnotified.rows).toHaveLength(1);
    expect(view.needsAttention.unnotified.problem).toBe(
      "The alert email cannot reach you: OPS_ALERT_TO is not set; no transactional sender is configured. Late rows reach you only here.",
    );
    const ready = await collectDashboard(fixture.roots, { ...base, ledger: () => null, siteActionsFor: (slug) => Promise.resolve(slug === "a-ready" ? [late] : []) });
    expect(ready.needsAttention.unnotified.problem).toBeNull();
  });

  it("a tenant whose action_log read fails fails the 36-hour check visibly instead of dropping out", async () => {
    await seed(fixture);
    const view = await collectDashboard(fixture.roots, {
      ...base,
      ledger: () => null,
      siteActionsFor: (slug) => (slug === "a-ready" ? Promise.reject(new Error("down")) : Promise.resolve([])),
    });
    expect(view.needsAttention.unnotified.problem).toContain("The unnotified check failed");
  });
});
