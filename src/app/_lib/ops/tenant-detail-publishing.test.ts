import { describe, expect, it } from "vitest";
import { emptySubscription } from "@/app/_lib/billing/store";
import { tempPublishStore } from "@/app/_lib/publish/testing";
import type { PublishStore } from "@/app/_lib/publish/store";
import { loadTenantExtras, type TenantExtrasDeps } from "./tenant-detail";

/** ADR-0034: ops sees a refused publish's code and its QA blocker rule ids, and the owner's last review. */

const SLUG = "alpha-roofing";
const AT = new Date("2026-10-17T21:00:00.000Z");

const deps = (publish: PublishStore): TenantExtrasDeps => ({
  backend: "files",
  ownerByStatus: async () => [],
  siteActions: async () => [],
  stockBySlug: async () => [],
  subscription: async (s) => emptySubscription(s),
  practiceArea: async () => null,
  ledger: null,
  publish,
});

describe("loadTenantExtras, publishing", () => {
  it("names the status, the review and the refusal with its rule ids", async () => {
    const store = tempPublishStore();
    await store.recordReview(SLUG, { accountId: "acct_alpha", ownerEmail: "owner@alpha.example", siteRef: "v1", pagesSha256: "b".repeat(64), paths: ["/"], confirmedAt: AT });
    await store.logEvent(SLUG, { action: "refused", result: "qa_blocked", actor: "owner:acct_alpha", siteRef: null, rules: ["INV-11 MI-license"], at: AT });
    const extras = await loadTenantExtras(SLUG, deps(store));
    expect(extras.publishing).toEqual({
      kind: "read",
      status: "preview",
      publishedAt: null,
      last: { action: "refused", result: "qa_blocked", rules: ["INV-11 MI-license"], actor: "owner:acct_alpha", at: AT.toISOString() },
      review: { accountId: "acct_alpha", ownerEmail: "owner@alpha.example", siteRef: "v1", confirmedAt: AT.toISOString() },
    });
  });

  it("a store that cannot be read says so instead of guessing", async () => {
    const broken = { ...tempPublishStore(), state: async () => Promise.reject(new Error("no 0032")) } as PublishStore;
    expect((await loadTenantExtras(SLUG, deps(broken))).publishing).toEqual({ kind: "unread" });
  });
});
