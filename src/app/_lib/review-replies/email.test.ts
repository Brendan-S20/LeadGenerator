import { join } from "node:path";
import { checkDraft } from "@/lib/reviews/draft-rules";
import { describe, expect, it, vi } from "vitest";
import { sendProblemOf } from "@/lib/providers/email/validate";
import { renderMail } from "@/lib/providers/email/smtp";
import type { EmailMessage } from "@/lib/providers/email/templates";
import { expectGolden } from "../testing/golden";
import { SAMPLE_FIXTURES } from "@/lib/pipeline/fixture-samples";
import { digestMessage, renderDigest, renderPostedNotice, sendReplyDigest } from "./email";

/**
 * Issue #69: the digest of new drafts and the posted notice, rendered and
 * pinned by golden files with made-up values. The transactional adapter is
 * mocked or refuses; nothing is sent.
 *
 * `UPDATE_GOLDEN=1 npx vitest run src/app/_lib/review-replies/email.test.ts`
 * rewrites the files after a deliberate copy change.
 */

const DIR = join(process.cwd(), "src/app/_lib/review-replies/__fixtures__");
const ACCOUNT = "https://customerready.test/account#replies";
const ENV = { NORTHLIGHT_REPLY_TO: "support@customerready.test" };
const BASE = { businessName: "Woodward Plumbing", accountUrl: ACCOUNT, tenantSlug: "woodward-plumbing", to: "owner@woodwardplumbing.test" };
const MSG = { ...BASE, replyTo: ENV.NORTHLIGHT_REPLY_TO };

const asText = (m: { subject: string; text: string }) => [`Subject: ${m.subject}`, "", m.text].join("\n");

describe("the digest email", () => {
  it.each([1, 3])("renders to its golden file for %i draft(s)", (count) => {
    expectGolden(join(DIR, `digest.${count}.txt`), asText(renderDigest({ ...BASE, count })));
  });

  it("carries no dash, no AI tell and no review content", () => {
    const m = digestMessage({ ...MSG, count: 2 });
    const all = JSON.stringify(m);
    expect(all).not.toMatch(new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`));
    expect(checkDraft(all).filter((v) => v.rule === "ai_tell")).toEqual([]);
    expect(Object.keys(m).sort()).toEqual(["data", "replyTo", "template", "to"]);
    expect(Object.keys(m.data).sort()).toEqual(["accountUrl", "businessName", "count", "subject", "tenantSlug", "text"]);
  });

  it("refuses a link that is not an https /account link", () => {
    expect(() => renderDigest({ ...BASE, count: 1, accountUrl: "http://customerready.test/account" })).toThrow();
    expect(() => renderDigest({ ...BASE, count: 1, accountUrl: "https://evil.test/login" })).toThrow();
    expect(() => renderDigest({ ...BASE, count: 0 })).toThrow();
  });

  it("the transactional gate refuses it as unapproved, after checking the payload", () => {
    const m = digestMessage({ ...MSG, count: 2 });
    expect(sendProblemOf(m, ENV)).toMatchObject({ kind: "notice_unapproved" });
    const smuggled = { ...m, data: { ...m.data, reviewText: "Late by an hour." } } as unknown as EmailMessage;
    expect(sendProblemOf(smuggled, ENV)).toMatchObject({ kind: "invalid_request" });
    // C7: Reply-To is the watched inbox exactly, and there is no fallback.
    const ownerReplyTo = { ...m, replyTo: "owner@woodwardplumbing.test" } as unknown as EmailMessage;
    expect(sendProblemOf(ownerReplyTo, ENV)).toMatchObject({ kind: "invalid_request" });
    const { replyTo: _dropped, ...noReplyTo } = m as { replyTo: string };
    expect(sendProblemOf(noReplyTo as unknown as EmailMessage, ENV)).toMatchObject({ kind: "invalid_request" });
    expect(sendProblemOf(m, {})).toMatchObject({ kind: "invalid_request" });
    const noLink = { ...m, data: { ...m.data, text: "Hi." } } as EmailMessage;
    expect(sendProblemOf(noLink, ENV)).toMatchObject({ kind: "invalid_request" });
  });

  it("rides through the SMTP renderer verbatim", () => {
    const m = digestMessage({ ...MSG, count: 1 });
    if (m.template !== "review_reply_drafts") throw new Error("wrong template");
    expect(renderMail(m)).toEqual({ subject: m.data.subject, text: m.data.text });
  });

  it("sendReplyDigest never emails a sample tenant", async () => {
    const send = vi.fn();
    const out = await sendReplyDigest({ ...BASE, count: 1, tenantSlug: SAMPLE_FIXTURES[0]!.slug }, { email: { kind: "transactional", send }, enabled: true, env: ENV });
    expect(out).toEqual({ sent: false, reason: "failed" });
    expect(send).not.toHaveBeenCalled();
  });

  it("sendReplyDigest refuses with the flag off before building a message", async () => {
    const send = vi.fn();
    expect(await sendReplyDigest({ ...BASE, count: 1 }, { email: { kind: "transactional", send } })).toEqual({ sent: false, reason: "flag_off" });
    expect(send).not.toHaveBeenCalled();
    expect(await sendReplyDigest({ ...BASE, count: 1, to: null }, { email: { kind: "transactional", send }, enabled: true })).toEqual({
      sent: false,
      reason: "no_recipient",
    });
    expect(await sendReplyDigest({ ...BASE, count: 1 }, { email: { kind: "transactional", send }, enabled: true, env: {} })).toEqual({
      sent: false,
      reason: "no_reply_to",
    });
    expect(send).not.toHaveBeenCalled();
  });
});

describe("the posted notice (INV-2), rendered only", () => {
  it("renders to its golden file", () => {
    const n = renderPostedNotice({ businessName: "Woodward Plumbing", postedAt: new Date("2026-11-10T15:00:00Z"), accountUrl: ACCOUNT, timeZone: "America/Detroit" });
    expectGolden(join(DIR, "posted-notice.txt"), asText(n));
    expect(n.html).toContain(ACCOUNT.replace(/&/g, "&amp;"));
    expect(n.html).not.toMatch(/<script/i);
    expect(n.text).not.toMatch(new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`));
  });
});
