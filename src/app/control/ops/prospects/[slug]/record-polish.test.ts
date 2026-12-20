import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { nextActionOf, recordHref, type BusinessListRow } from "@/app/_lib/ops/business-list";
import type { ProspectRow } from "@/app/_lib/ops/prospects";
import type { SiteStatus } from "@/app/_lib/ops/site-status";
import type { OwnerPhotoView, TenantExtras } from "@/app/_lib/ops/tenant-detail";
import { publicUrlOf, RecordHeader } from "./record-view";
import { EmailText, PhotosBlock, SubscriptionBlock } from "./sections";

/** Issue #244: the record's three polish fixes. Made-up TEST data only. */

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

const site = (bucket: "private_draft" | "outreach" | "customer_live" | "offline"): SiteStatus =>
  ({
    publish: { bucket, visibility: bucket, cause: null, publishedAt: null, tenantStatus: "live", lastUnpublishResult: null },
    plan: { status: "no_plan", test: false, mode: null, paused: false },
    domain: { kind: "none" },
  }) as unknown as SiteStatus;

const row = (patch: Partial<BusinessListRow>): BusinessListRow => ({ prospect: prospect("test-roofing"), site: site("private_draft"), stage: "draft_ready", tasks: [], ...patch });

const header = (r: BusinessListRow) => renderToStaticMarkup(createElement(RecordHeader, { name: "Test Roofing", publicUrl: null, next: nextActionOf(r), aside: null }));

describe("issue #244: a waiting next action is words, a real action is a button", () => {
  it("marks every stage that waits on someone else as waiting", () => {
    expect(nextActionOf(row({ stage: "awaiting_business_review" }))).toEqual({
      label: "Wait for the business to confirm its facts",
      href: recordHref("test-roofing", "facts"),
      late: false,
      waiting: true,
    });
    expect(nextActionOf(row({ stage: "ready_to_subscribe" })).waiting).toBe(true);
    expect(nextActionOf(row({ stage: "researching", prospect: prospect("test-roofing", { generation: "generating" }) })).waiting).toBe(true);
    expect(nextActionOf(row({ stage: "draft_ready", site: site("outreach") })).waiting).toBe(true);
  });

  it("every label that starts with Wait is waiting, and no waiting state is a link", () => {
    const stages = ["new_request", "researching", "draft_ready", "awaiting_business_review", "ready_to_subscribe", "active_customer", "paused_or_canceled", null] as const;
    const gens = ["none", "generating", "ready"] as const;
    const buckets = ["private_draft", "outreach", "customer_live", "offline"] as const;
    for (const stage of stages)
      for (const generation of gens)
        for (const bucket of buckets) {
          const next = nextActionOf(row({ stage, site: site(bucket), prospect: prospect("test-roofing", { generation }) }));
          if (/^Wait\b/.test(next.label)) expect(next.waiting, next.label).toBe(true);
        }
  });

  it("renders a waiting state as plain text in the record header, with no button", () => {
    const html = header(row({ stage: "awaiting_business_review" }));
    expect(html).toContain('data-next="waiting"');
    expect(html).toContain("Wait for the business to confirm its facts");
    expect(html).not.toContain("ops-btn");
    expect(html).not.toContain('data-next="action"');
  });

  it("keeps a real action as the primary button", () => {
    const html = header(row({ stage: "draft_ready" }));
    expect(html).toContain('data-next="action"');
    expect(html).toMatch(/<a class="ops-btn ops-btn-primary" href="\/ops\/prospects\/test-roofing\?tab=site"[^>]*>Review the draft site<\/a>/);
  });
});

const photo = (mediaId: string, reviewStatus: OwnerPhotoView["reviewStatus"]): OwnerPhotoView => ({
  mediaId,
  slot: "job1_after",
  altText: `TEST photo ${mediaId}`,
  width: 1600,
  height: 1200,
  reviewStatus,
  reviewedBy: null,
  reviewedAt: null,
  createdAt: "2026-11-10T12:00:00.000Z",
});

const extras = (patch: Partial<TenantExtras>): TenantExtras =>
  ({
    backend: "files",
    subscription: {
      state: "none",
      tier: null,
      tierName: null,
      priceUsd: null,
      ownerEmail: null,
      claimedAt: null,
      startedAt: null,
      currentPeriodEnd: null,
      canceledAt: null,
      publishedAt: null,
      test: true,
    },
    ownerPhotos: [],
    stockPhotos: null,
    actions: [],
    ...patch,
  }) as TenantExtras;

describe("issue #244: a withdrawn upload never requests its removed file", () => {
  it("shows the placeholder for withdrawn and the image for approved, pending and rejected", () => {
    const html = renderToStaticMarkup(
      createElement(PhotosBlock, {
        slug: "test-roofing",
        extras: extras({ ownerPhotos: [photo("m-gone", "withdrawn"), photo("m-ok", "approved"), photo("m-wait", "pending"), photo("m-no", "rejected")] }),
      }),
    );
    expect(html).not.toContain("m-gone/640.webp");
    expect(html.match(/data-photo="withdrawn"/g)).toHaveLength(1);
    expect(html).toContain("Withdrawn, file removed");
    for (const id of ["m-ok", "m-wait", "m-no"]) expect(html).toMatch(new RegExp(`<img src="[^"]*/${id}/640\\.webp"`));
    expect(html.match(/<img /g)).toHaveLength(3);
  });
});

describe("issue #244: the owner email breaks only after @ or a dot", () => {
  it("offers a break only after @ and each dot, keeps each part (hyphens included) whole, and keeps the full address on hover", () => {
    const html = renderToStaticMarkup(createElement(EmailText, { email: "test.owner.longname@example-roofing.test" }));
    const parts = ["test.", "owner.", "longname@", "example-roofing.", "test"].map((p) => `<span class="ops-email-part">${p}</span>`);
    expect(html).toBe(`<span class="ops-email" title="test.owner.longname@example-roofing.test">${parts.join("<wbr/>")}</span>`);
  });

  it("is what the Billing tab's subscription block renders", () => {
    const base = extras({});
    const html = renderToStaticMarkup(createElement(SubscriptionBlock, { extras: { ...base, subscription: { ...base.subscription, ownerEmail: "owner@test.example" } } }));
    expect(html).toContain('title="owner@test.example"><span class="ops-email-part">owner@</span><wbr/><span class="ops-email-part">test.</span><wbr/><span class="ops-email-part">example</span></span>');
  });
});

describe("publicUrlOf (#42): a custom domain is the public address only with an issued certificate", () => {
  const set = (status: string, ssl: string | null) => ({ kind: "set", domain: "a-roofing.com", status, ssl }) as const;
  it("uses the domain when verified and issued", () => {
    expect(publicUrlOf("a", "customer_live", set("verified", "issued"), "customerready.app")).toBe("https://a-roofing.com");
  });
  it("keeps the platform host for verified-without-cert, pending, failed and unverified", () => {
    for (const d of [set("verified", null), set("verified", "pending"), set("verified", "failed"), set("pending", "issued"), { kind: "none" } as const]) {
      expect(publicUrlOf("a", "customer_live", d, "customerready.app")).toBe("https://a.customerready.app");
    }
  });
});
