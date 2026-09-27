import { describe, expect, it } from "vitest";
import type { LedgerRow } from "./customer-write";
import { owedFromRows, rebuiltNoticesOwed, rebuiltResendPreflight, type RebuiltResendDeps } from "./rebuilt-notice-resend";

/**
 * G2's reading of the ledger: which site_rebuilt notice is still owed, and the
 * re-send's preflight. The act itself is proven through the real route in
 * `src/app/control/ops/generation/act/route.test.ts`.
 */

const SLUG = "alpha-roofing";
/** `null` for ref and rebuiltAt writes a row from before they were recorded. */
const promoted = (at: string, notice: string, ref: string | null = "r1", rebuiltAt: string | null = at): LedgerRow => ({
  action: "site.regenerate",
  target: SLUG,
  at,
  detail: { slug: SLUG, outcome: "promoted", claimed: true, notice, ...(ref ? { ref } : {}), ...(rebuiltAt ? { rebuiltAt } : {}) },
});
const resend = (at: string, notice: string, ref = "r1"): LedgerRow => ({
  action: "site.rebuilt_notice",
  target: SLUG,
  at,
  detail: { slug: SLUG, ref, notice, resend: true },
});
const discarded = (at: string): LedgerRow => ({ action: "site.regenerate", target: SLUG, at, detail: { slug: SLUG, outcome: "discarded", reason: "unchanged" } });

describe("owedFromRows", () => {
  it("a promoted regenerate whose notice failed is owed; sent and not_claimed are not", () => {
    expect(owedFromRows(SLUG, [promoted("2026-09-27T10:00:00.000Z", "failed:SmtpError")])).toEqual({
      slug: SLUG,
      ref: "r1",
      rebuiltAt: "2026-09-27T10:00:00.000Z",
      notice: "failed:SmtpError",
      at: "2026-09-27T10:00:00.000Z",
    });
    expect(owedFromRows(SLUG, [promoted("2026-09-27T10:00:00.000Z", "sent")])).toBeNull();
    expect(owedFromRows(SLUG, [promoted("2026-09-27T10:00:00.000Z", "not_claimed")])).toBeNull();
    expect(owedFromRows(SLUG, [])).toBeNull();
  });

  it("a later re-send for the same ref clears it when sent, and updates the failure when not", () => {
    const failed = promoted("2026-09-27T10:00:00.000Z", "failed:SmtpError");
    expect(owedFromRows(SLUG, [failed, resend("2026-09-27T11:00:00.000Z", "sent")])).toBeNull();
    expect(owedFromRows(SLUG, [failed, resend("2026-09-27T11:00:00.000Z", "failed:EmailError")])).toMatchObject({
      notice: "failed:EmailError",
      at: "2026-09-27T11:00:00.000Z",
    });
    // A re-send for another version does not clear this one.
    expect(owedFromRows(SLUG, [failed, resend("2026-09-27T11:00:00.000Z", "sent", "r0")])).toMatchObject({ ref: "r1" });
  });

  it("the latest promoted regenerate decides; a discard does not change what is served", () => {
    const older = promoted("2026-09-26T10:00:00.000Z", "failed:SmtpError", "r0");
    expect(owedFromRows(SLUG, [older, promoted("2026-09-27T10:00:00.000Z", "sent", "r1")])).toBeNull();
    expect(owedFromRows(SLUG, [older, discarded("2026-09-27T10:00:00.000Z")])).toMatchObject({ ref: "r0" });
  });

  it("a row written before refs were recorded is still owed, with no ref", () => {
    expect(owedFromRows(SLUG, [promoted("2026-09-27T10:00:00.000Z", "failed:SmtpError", null, null)])).toMatchObject({ ref: null, rebuiltAt: null });
  });
});

describe("rebuiltNoticesOwed", () => {
  it("groups by tenant, oldest first; null without a ledger or on a failed read", async () => {
    const other = { ...promoted("2026-09-25T10:00:00.000Z", "failed:SmtpError", "b1"), target: "beta-roofing" };
    const rows = [promoted("2026-09-27T10:00:00.000Z", "failed:SmtpError"), other];
    expect((await rebuiltNoticesOwed({ list: async () => rows }))?.map((o) => o.slug)).toEqual(["beta-roofing", SLUG]);
    expect(await rebuiltNoticesOwed(null)).toBeNull();
    expect(await rebuiltNoticesOwed({ list: async () => Promise.reject(new Error("down")) })).toBeNull();
  });
});

describe("rebuiltResendPreflight refuses by name and sends nothing", () => {
  const sent: unknown[] = [];
  const base = (over: Partial<RebuiltResendDeps> = {}, rows: LedgerRow[] = [promoted("2026-09-27T10:00:00.000Z", "failed:SmtpError")]): RebuiltResendDeps => ({
    ledger: () => ({ list: async () => rows }),
    servedRef: async () => "r1",
    businessName: async () => "Alpha Roofing",
    recipient: async () => "owner@alpha.example",
    siteLink: async () => "https://alpha-roofing.customerready.app/?k=abc",
    email: { send: async (m) => void sent.push(m) },
    replyTo: "help@customerready.example",
    approved: true,
    now: () => new Date("2026-09-27T12:00:00.000Z"),
    ...over,
  });

  it("each miss, in order", async () => {
    expect(await rebuiltResendPreflight(SLUG, base({ ledger: () => null }))).toBe("ledger_unavailable");
    expect(await rebuiltResendPreflight(SLUG, base({}, []))).toBe("nothing_owed");
    expect(await rebuiltResendPreflight(SLUG, base({}, [promoted("2026-09-27T10:00:00.000Z", "failed:X", null, null)]))).toBe("no_record");
    expect(await rebuiltResendPreflight(SLUG, base({ servedRef: async () => "r2" }))).toBe("not_served");
    expect(await rebuiltResendPreflight(SLUG, base({ servedRef: async () => null }))).toBe("not_served");
    expect(await rebuiltResendPreflight(SLUG, base({ email: null }))).toBe("no_email_sender");
    expect(await rebuiltResendPreflight(SLUG, base({ replyTo: null }))).toBe("no_reply_to");
    expect(await rebuiltResendPreflight(SLUG, base({ recipient: async () => null }))).toBe("no_recipient");
    expect(await rebuiltResendPreflight(SLUG, base({ siteLink: async () => Promise.reject(new Error("no secret")) }))).toBe("no_site_link");
    expect(await rebuiltResendPreflight(SLUG, base({ siteLink: async () => "https://app.customerready.app/account/verify?token=x" }))).toBe("no_site_link");
    expect(await rebuiltResendPreflight(SLUG, base({ approved: false }))).toBe("notice_unapproved");
    expect(await rebuiltResendPreflight(SLUG, base({ servedRef: async () => Promise.reject(new Error("db down")) }))).toBe("read_failed");
    expect(typeof (await rebuiltResendPreflight(SLUG, base()))).toBe("object");
    expect(sent).toEqual([]);
  });
});
