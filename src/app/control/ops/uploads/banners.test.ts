import { describe, expect, it } from "vitest";
import {
  approveResultOf,
  notApprovedResultOf,
  withdrawResultOf,
  type ApproveResult,
  type WithdrawResult,
} from "@/app/_lib/ops/photo-write";
import type { PromoteOutcome, PromoteRefusal, SkippedPhoto } from "@/app/_lib/photos/promote";
import { APPROVE_BANNER, AUDIT_FAILED_BANNER, WITHDRAW_BANNER, approveBanner, approvePlacementLine, auditFailedBanner, withdrawBanner } from "./banners";

/**
 * Operator truth on /ops/uploads (slice 4 compliance review follow-up): every
 * outcome of the promote an approve or a withdraw runs maps to a result key,
 * and every key to a plain banner that says what actually happened. The one
 * that started this: approve in postgres mode without a live sender records
 * the approval, the promote refuses no_email_sender, and the banner must say
 * the photo is not on the site, not that it was published.
 */

const ID = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

/** Every PromoteRefusal. The Record types in banners.ts make a missing one a typecheck failure; this list drives the runtime check. */
const REFUSALS: readonly PromoteRefusal[] = [
  "no_email_sender",
  "no_reply_to",
  "no_recipient",
  "no_site_link",
  "no_served_site",
  "no_inputs",
  "inputs_changed",
  "variants_unreadable",
  "unrequested_removal",
  "owner_photo_below_floor",
  "owner_ledger_pending",
];
const SKIPS: readonly SkippedPhoto["why"][] = ["grant_revoked", "variants_missing", "not_in_pack"];

const SENT = { rows: 1, notified: true } as const;
const UNSENT = { rows: 1, notified: false, error: "Error" } as const;

const refused = (reason: PromoteRefusal): PromoteOutcome => ({ kind: "refused", reason, detail: "d" });
const promoted = (over: Partial<Extract<PromoteOutcome, { kind: "promoted" }>> = {}): PromoteOutcome => ({
  kind: "promoted",
  ref: "v2",
  added: [],
  removed: [],
  skipped: [],
  notify: SENT,
  ...over,
});
const unchanged = (over: Partial<Extract<PromoteOutcome, { kind: "unchanged" }>> = {}): PromoteOutcome => ({
  kind: "unchanged",
  placed: [],
  skipped: [],
  notify: SENT,
  ...over,
});

const SUCCESS_WORDS = /published|is on the site|off the site/;

describe("approve: each promote outcome maps to its banner", () => {
  it("maps every refusal to its own key and a banner that says the photo is not on the site", () => {
    for (const reason of REFUSALS) {
      const key = approveResultOf(ID, refused(reason), false);
      expect(key).toBe(reason);
      const banner = approveBanner(key);
      expect(banner, reason).toBeTruthy();
      expect(banner, reason).not.toMatch(SUCCESS_WORDS);
    }
  });

  it("reports no_email_sender as recorded and not on the site, never as success", () => {
    const key = approveResultOf(ID, refused("no_email_sender"), false);
    expect(key).toBe("no_email_sender");
    expect(approveBanner(key)).toBe("Approved and recorded. The photo is not on the site yet: no email sender is configured.");
  });

  it("reports no_served_site as recorded only, going up with the next generation", () => {
    expect(approveBanner(approveResultOf(ID, refused("no_served_site"), false))).toBe(
      "Approved and recorded. No site is served yet, so the photo goes up with the next generation.",
    );
  });

  it("maps qa_failed and stale to their own banners, neither a success", () => {
    const qa = approveResultOf(ID, { kind: "qa_failed", findings: [], mediaIds: [ID] }, false);
    const stale = approveResultOf(ID, { kind: "stale" }, false);
    expect([qa, stale]).toEqual(["qa_failed", "stale"]);
    expect(approveBanner(qa)).toMatch(/QA gate/);
    expect(approveBanner(stale)).toMatch(/another change/);
    for (const k of [qa, stale]) expect(approveBanner(k)).not.toMatch(SUCCESS_WORDS);
  });

  it("reports promoted only when the served pages draw this photo, and says when the owner's email did not send", () => {
    expect(approveResultOf(ID, promoted({ added: [ID] }), true)).toBe("promoted");
    expect(approveResultOf(ID, unchanged({ placed: [ID] }), true)).toBe("promoted");
    expect(approveResultOf(ID, promoted({ added: [ID], notify: UNSENT }), true)).toBe("promoted_unnotified");
    expect(approveBanner("promoted")).toMatch(/is on the site and the owner was emailed/);
    expect(approveBanner("promoted_unnotified")).toMatch(/did not send/);
  });

  it("does not call another photo's promote a success for this one", () => {
    // The promote put OTHER up; this photo waits.
    expect(approveResultOf(ID, promoted({ added: [OTHER] }), false)).toBe("not_placed");
    expect(approveResultOf(ID, unchanged({ placed: [OTHER] }), false)).toBe("not_placed");
    expect(approveBanner("not_placed")).not.toMatch(SUCCESS_WORDS);
  });

  it("names why the promote skipped this photo", () => {
    for (const why of SKIPS) {
      const key = approveResultOf(ID, promoted({ added: [OTHER], skipped: [{ mediaId: ID, why }] }), false);
      expect(key).toBe(`skipped_${why}`);
      expect(approveBanner(key), why).toBeTruthy();
      expect(approveBanner(key), why).not.toMatch(SUCCESS_WORDS);
    }
  });

  it("maps an approval that moved nothing to why", () => {
    expect(notApprovedResultOf({ moved: [], already: [], missing: [ID], refused: [] })).toBe("not_found");
    expect(notApprovedResultOf({ moved: [], already: [], missing: [], refused: [{ id: ID, why: "rejected" }] })).toBe("refused_rejected");
    expect(notApprovedResultOf({ moved: [], already: [], missing: [], refused: [{ id: ID, why: "withdrawn" }] })).toBe("refused_withdrawn");
    expect(notApprovedResultOf({ moved: [], already: [], missing: [], refused: [{ id: ID, why: "grant_revoked" }] })).toBe(
      "refused_grant_revoked",
    );
    for (const k of ["not_found", "refused_rejected", "refused_withdrawn", "refused_grant_revoked"] as const) {
      expect(approveBanner(k)).toMatch(/^Nothing was approved/);
    }
  });
});

describe("withdraw: each promote outcome maps to its banner", () => {
  it("maps every refusal on a drawn photo to a banner that says its frame stays", () => {
    for (const reason of REFUSALS) {
      const key = withdrawResultOf(ID, refused(reason), true);
      expect(key).toBe(reason);
      const banner = withdrawBanner(key);
      expect(banner, reason).toBeTruthy();
      expect(banner, reason).not.toMatch(SUCCESS_WORDS);
    }
    expect(withdrawBanner("no_email_sender")).toMatch(/frame stays on the page.*no email sender is configured/);
  });

  it("maps qa_failed and stale on a drawn photo to frame-stays banners", () => {
    expect(withdrawResultOf(ID, { kind: "qa_failed", findings: [], mediaIds: [] }, true)).toBe("qa_failed");
    expect(withdrawResultOf(ID, { kind: "stale" }, true)).toBe("stale");
    expect(withdrawBanner("qa_failed")).toMatch(/frame stays/);
    expect(withdrawBanner("stale")).toMatch(/frame stays/);
  });

  it("reports removed only when the promote took this photo off, and says when the owner's email did not send", () => {
    expect(withdrawResultOf(ID, promoted({ removed: [ID] }), true)).toBe("removed");
    expect(withdrawResultOf(ID, promoted({ removed: [ID], notify: UNSENT }), true)).toBe("removed_unnotified");
    expect(withdrawResultOf(ID, promoted({ removed: [OTHER] }), true)).toBe("still_on_site");
    expect(withdrawResultOf(ID, unchanged(), true)).toBe("still_on_site");
    expect(withdrawBanner("still_on_site")).not.toMatch(SUCCESS_WORDS);
  });

  it("a photo the served pages never drew is withdrawn whatever the promote did", () => {
    for (const outcome of [refused("no_email_sender"), { kind: "stale" } as const, unchanged(), promoted()]) {
      expect(withdrawResultOf(ID, outcome, false)).toBe("not_on_site");
    }
    expect(withdrawBanner("not_on_site")).toMatch(/was not on the site/);
  });
});

describe("the banner tables", () => {
  it("has a non-empty banner for every result key, with no em dash", () => {
    for (const [k, v] of [...Object.entries(APPROVE_BANNER), ...Object.entries(WITHDRAW_BANNER)]) {
      expect(v.trim().length, k).toBeGreaterThan(20);
      expect(v.includes(String.fromCharCode(0x2014)), k).toBe(false);
    }
    const approveKeys: ApproveResult[] = Object.keys(APPROVE_BANNER) as ApproveResult[];
    const withdrawKeys: WithdrawResult[] = Object.keys(WITHDRAW_BANNER) as WithdrawResult[];
    for (const r of REFUSALS) {
      expect(approveKeys).toContain(r);
      expect(withdrawKeys).toContain(r);
    }
  });

  it("renders nothing for an absent, unknown or prototype key", () => {
    for (const k of [undefined, "", "sent", "toString", "__proto__", ["promoted"]]) {
      expect(approveBanner(k)).toBeNull();
      expect(withdrawBanner(k)).toBeNull();
    }
  });
});

describe("the audit=failed banner (withAuditFlag, INV-28 clause 5 amendment condition 2)", () => {
  it("shows for failed, also when the parameter repeats", () => {
    expect(auditFailedBanner("failed")).toBe(AUDIT_FAILED_BANNER);
    expect(auditFailedBanner(["failed", "failed"])).toBe(AUDIT_FAILED_BANNER);
    expect(auditFailedBanner(["ok", "failed"])).toBe(AUDIT_FAILED_BANNER);
  });

  it("shows nothing for absent or any other value", () => {
    for (const v of [undefined, null, "", "ok", "FAILED", "failed ", "toString", ["ok"], []]) {
      expect(auditFailedBanner(v), String(v)).toBeNull();
    }
  });

  it("is plain and factual: the change stands, the row is missing, what to do, and no em dash", () => {
    expect(AUDIT_FAILED_BANNER).toContain("A change was made");
    expect(AUDIT_FAILED_BANNER).toContain("operator audit row did not save");
    expect(AUDIT_FAILED_BANNER).toContain("Record what you did in the journal.");
    expect(AUDIT_FAILED_BANNER.includes(String.fromCharCode(0x2014))).toBe(false);
  });
});

describe("the approve banner names what the promote placed (issue #66, review of 2026-11-15)", () => {
  it("names the slot and the position it went to, and the other half a completed pair put up", () => {
    expect(approvePlacementLine({ approve: "promoted", slot: "job1_after", placed: "pair", added: "job1_before,job1_after" })).toBe(
      "Placed: photo job1_after, in the before and after pair. The same promote also put up photo job1_before.",
    );
    expect(approvePlacementLine({ approve: "promoted", slot: "truck", placed: "hero", added: "truck" })).toBe(
      "Placed: photo truck, as the main photo at the top of the page.",
    );
    expect(approvePlacementLine({ approve: "promoted_unnotified", slot: "crew", placed: "page" })).toBe("Placed: photo crew, on the page.");
    expect(approvePlacementLine({ approve: "promoted", placed: "site" })).toBe("Placed: this photo, on the site.");
  });

  it("says nothing was placed, for that slot, beside the first line's reason", () => {
    expect(approveBanner("not_placed")).toContain("not on the site");
    expect(approvePlacementLine({ approve: "not_placed", slot: "job1_before", placed: "none" })).toBe("Nothing was placed on the site for photo job1_before.");
    expect(approvePlacementLine({ approve: "no_email_sender", slot: "crew", placed: "none" })).toBe("Nothing was placed on the site for photo crew.");
  });

  it("shows no line for an older link, an unknown result or position, and never echoes a malformed slot", () => {
    expect(approvePlacementLine({ approve: "promoted" })).toBeNull();
    expect(approvePlacementLine({ approve: "made_up", placed: "pair" })).toBeNull();
    expect(approvePlacementLine({ approve: "promoted", placed: "roof" })).toBeNull();
    const line = approvePlacementLine({ approve: "promoted", slot: "<b>x</b>", placed: "pair", added: "<i>,job1_before" });
    expect(line).toBe("Placed: this photo, in the before and after pair. The same promote also put up photo job1_before.");
    expect(approvePlacementLine({ approve: "promoted", slot: ["crew", "truck"], placed: "page" })).toBe("Placed: this photo, on the page.");
  });

  it("carries no em dash", () => {
    const line = approvePlacementLine({ approve: "promoted", slot: "job1_after", placed: "pair", added: "job1_before" }) ?? "";
    expect(line.includes(String.fromCharCode(0x2014))).toBe(false);
  });
});
