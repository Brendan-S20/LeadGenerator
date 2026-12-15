import type { ProfileChange } from "@/lib/providers/gbp";
import { EMAIL_FOOTER } from "../photos/copy";
import { escapeHtml } from "../photos/html";
import { noticeDate } from "../sites/rebuilt-notice";

/**
 * The owner notice for profile changes (issue #64): INV-2 and Terms section 3
 * promise an email within 48 hours of every change we make on the owner's
 * behalf. One email covers every field one sync changed. Each field shows our
 * new value only: Google's old value is Business Profile Content, and mailing
 * it is a copy outside the 30-day purge (INV-6, O2; compliance ruling c on
 * PR #147, whose words these are). `businessName` comes from
 * `business_facts`, never the location's title.
 *
 * `change-notice-send.ts` hands it to the `gbp_profile_changed` template,
 * which every adapter refuses while `GBP_CHANGE_NOTICE_APPROVED` is false.
 * Wording approved by Brendan via SIC, 2026-12-15 10:11 AM ET, as written; the
 * INV-8 amendment of the same date is in docs/03. The gate stays false.
 *
 * The render is pure and pinned by golden files in `__fixtures__/`, which hold only made-up values.
 */
export const CHANGE_NOTICE_COPY_STATUS = "draft_pending_compliance" as const;

export interface ChangeNoticeInput {
  readonly businessName: string;
  readonly changes: readonly ProfileChange[];
  readonly changedAt: Date;
  /** Where the owner disconnects. An absolute https URL to /account. */
  readonly accountUrl: string;
  readonly now?: Date;
  readonly timeZone?: string;
}

export interface ChangeNotice {
  readonly subject: string;
  readonly text: string;
  readonly html: string;
}

export function renderChangeNotice(input: ChangeNoticeInput): ChangeNotice {
  const name = input.businessName.trim();
  if (name.length < 1 || name.length > 80 || /[\r\n<>]/.test(name)) throw new Error("businessName must be one plain line");
  if (input.changes.length === 0) throw new Error("a change notice needs at least one change");
  const account = new URL(input.accountUrl);
  if (account.protocol !== "https:") throw new Error("accountUrl must be https");
  const when = noticeDate(input.changedAt, input.now ?? input.changedAt, input.timeZone);
  const count = input.changes.length === 1 ? "one thing" : `${input.changes.length} things`;

  const subject = `We updated ${name} on Google`;
  const intro = `On ${when}, we changed ${count} on the Google Business Profile for ${name}, to match the facts you confirmed for your site.`;
  const fix = "If any of this is wrong, reply to this email and tell us what it should say. We will fix it on Google.";
  const why = "You agreed to these updates when you connected your profile. You can turn them off at any time from your account:";

  const text = [
    "Hi,",
    "",
    intro,
    "",
    ...input.changes.flatMap((c) => [c.label, `Now: ${c.after}`, ""]),
    fix,
    "",
    `${why} ${account.toString()}`,
    "",
    EMAIL_FOOTER,
    "",
  ].join("\n");

  const rows = input.changes
    .map(
      (c) =>
        `<tr><th scope="row" style="text-align:left;padding:8px 12px 8px 0;vertical-align:top">${escapeHtml(c.label)}</th>` +
        `<td style="padding:8px 0">Now: ${escapeHtml(c.after)}</td></tr>`,
    )
    .join("\n");
  const html = [
    `<!doctype html><html lang="en"><body style="font-family:system-ui,sans-serif;font-size:16px;line-height:1.5;color:#1a1a1a">`,
    `<p>Hi,</p>`,
    `<p>${escapeHtml(intro)}</p>`,
    `<table role="presentation" style="border-collapse:collapse">`,
    rows,
    `</table>`,
    `<p>${escapeHtml(fix)}</p>`,
    `<p>${escapeHtml(why)} <a href="${escapeHtml(account.toString())}">${escapeHtml(account.toString())}</a></p>`,
    `<p style="color:#555;font-size:14px">${escapeHtml(EMAIL_FOOTER)}</p>`,
    `</body></html>`,
    "",
  ].join("\n");

  return { subject, text, html };
}
