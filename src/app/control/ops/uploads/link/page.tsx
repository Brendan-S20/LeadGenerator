import { cookies } from "next/headers";
import { requireOperator } from "@/app/_lib/ops/require-operator";
import { currentWriteSession, opsSessionCookieValue } from "@/app/_lib/ops/write-session";
import { opsCsrfToken } from "@/app/_lib/ops/csrf";
import {
  defaultPhotoLinkSendDeps,
  openReceipt,
  preflightPhotoLink,
  RECEIPT_COOKIE,
  type LinkReceipt,
  type Preflight,
} from "@/app/_lib/ops/photo-link-send";
import { auditFailedBanner } from "@/app/control/ops/uploads/banners";
import { LINK_RESULT_MESSAGE } from "./copy";
import { SendLinkView } from "./view";

/**
 * /ops/uploads/link?slug=<slug>. Issue #219: Send photo link, the console
 * replacement for `npm run photo-link -- <slug>` and `--revoke`.
 *
 * A GET page, gated by `requireOperator()` first like every ops page (INV-28
 * clause 3). It runs the send's own preflight, read-only, and shows what a send
 * would do: From, To (the claimed account's address, never typed), Reply-To and
 * Subject, or the refusal by name. A write-capable named operator gets the
 * Send button (with the not-a-real-owner statement for a `cr-test-` tenant while
 * U2 and U7 are false) and a Revoke button; both POST to `/ops/uploads/act`,
 * which asserts write capability first and checks CSRF. A read-only session sees
 * the details and no form.
 *
 * After a send, the receipt (From, To, Reply-To, Subject, Message-ID) comes from
 * a signed HttpOnly cookie only this session can open. The link is never on
 * this page: it is not in the receipt, the URL, or the preflight.
 */

export const dynamic = "force-dynamic";

const SLUG = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;

export default async function OpsSendPhotoLinkPage({
  searchParams,
}: {
  searchParams: Promise<{ slug?: string; result?: string; count?: string; audit?: string | string[] }>;
}) {
  await requireOperator();
  const q = await searchParams;
  const slug = typeof q.slug === "string" && SLUG.test(q.slug) ? q.slug : null;
  const baseNote = typeof q.result === "string" && Object.hasOwn(LINK_RESULT_MESSAGE, q.result) ? (LINK_RESULT_MESSAGE[q.result] as string) : null;
  const revokedCount = q.result === "revoked" && typeof q.count === "string" && /^\d{1,2}$/.test(q.count) ? Number(q.count) : null;
  const resultNote =
    baseNote !== null && revokedCount !== null ? `${baseNote} ${revokedCount} open link${revokedCount === 1 ? "" : "s"} revoked.` : baseNote;
  const auditNote = auditFailedBanner(q.audit);

  const session = await currentWriteSession();
  const cookieValue = await opsSessionCookieValue();
  const csrf = session && cookieValue ? opsCsrfToken(cookieValue) : null;
  const write = session && csrf ? { csrf, operator: session.operator.displayName } : null;

  let receipt: LinkReceipt | null = null;
  if (slug && q.result === "sent" && cookieValue) {
    const opened = openReceipt((await cookies()).get(RECEIPT_COOKIE)?.value, cookieValue);
    receipt = opened && opened.slug === slug ? opened : null;
  }

  let pre: Preflight | null = null;
  let notWired = false;
  if (slug && !receipt) {
    try {
      pre = await preflightPhotoLink(slug, defaultPhotoLinkSendDeps());
    } catch {
      notWired = true;
    }
  }

  // Revoke is offered for any tenant that exists, even one a send is refused for
  // (a link minted earlier from the CLI can still be stopped here).
  const canRevoke =
    slug !== null && !notWired && (receipt !== null || (pre !== null && !(pre.kind === "refused" && (pre.reason === "unknown_tenant" || pre.reason === "sample"))));

  return <SendLinkView slug={slug} pre={pre} receipt={receipt} write={write} resultNote={resultNote} auditNote={auditNote} notWired={notWired} canRevoke={canRevoke} />;
}
