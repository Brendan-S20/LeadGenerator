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
    { to: "owner@testbed.example", template: "magic_link", data: { businessName: "Alpha", linkUrl: "https://app.example/x?t=secret", expiresAt: NOW, subject: "Your CustomerReady sign-in link", text: `Sign in:\n\n${"https://app.example/x?t=secret"}` } },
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
