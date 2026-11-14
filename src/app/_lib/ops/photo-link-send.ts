import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { selectDataBackend, type DataBackend } from "@/app/_lib/data-backend";
import { isSampleSlug } from "@/lib/pipeline/fixture-samples";
import { refuseSampleTenant } from "@/app/_lib/samples/refuse";
import { transactionalFromHeaderOf, transactionalSenderStatusOf } from "@/lib/providers/email/select";
import { LINK_EMAIL_SUBJECT, realOwnerConditionsMet, REAL_OWNER_LINK_CONDITIONS } from "@/app/_lib/photos/copy";
import { composeLinkEmail, REPLY_TO_ENV, transactionalPhotoEmailSender, watchedReplyTo, type PhotoEmailSender } from "@/app/_lib/photos/email";
import { mintEligibility, mintPhotoLink, type MintRefusal, type TenantFacts } from "@/app/_lib/photos/link";
import type { PhotoTables } from "@/app/_lib/photos/tables";
import { accountAddress, photoTablesFor, storeTenantFacts } from "@/app/_lib/photos/wiring";
import { OPS_SESSION_SIGNING_SECRET_ENV, OPS_SESSION_SIGNING_SECRET_MIN_LENGTH } from "./gate";
import { thrownKind } from "./write-audit";

/**
 * Issue #219: Send photo link, the operator-only console action that replaces
 * `npm run photo-link -- <slug>` for one tenant. It runs server-side with the
 * process's own env, so no service-role key, SMTP value or reply-to ever
 * reaches an operator's laptop or an agent.
 *
 * WHAT IT REUSES, UNCHANGED. The mint is `mintPhotoLink` (14-day expiry, the
 * 24-photo cap, the older open link superseded, the token's SHA-256 only
 * stored). The email is `composeLinkEmail`, spec 9.7's recommended words (U7),
 * through the transactional provider the CLI uses
 * (`transactionalPhotoEmailSender`). Revoke is the CLI's `revokeOpen`.
 *
 * ITS REFUSALS, all checked BEFORE a link row is written (`preflightPhotoLink`),
 * so a refusal leaves nothing behind:
 *   - the mint's own: no such tenant, not claimed, canceled, no pack; a sample
 *     slug (SG1);
 *   - no live transactional sender; `NORTHLIGHT_REPLY_TO` unset, or set to
 *     something that is not one plain address (U2);
 *   - the claimed account has no address;
 *   - the real-owner gate: while the INV-14 ruling's U2 and U7 are false,
 *     against the database (`DATA_BACKEND=postgres`) a link may reach a real
 *     owner, so it is refused. The CLI's `--not-a-real-owner` test path is kept
 *     here for a `cr-test-` tenant ONLY (the issue #66 runbook's naming), and
 *     only when the operator ticks the statement on the confirm page.
 *
 * RECIPIENT LOCK. The only address a link is sent to is the claimed account's
 * own (`accountAddress`, as the CLI). Nothing the operator posts can name or
 * override a recipient: the send reads no `to` field at all.
 *
 * THE LINK IS NEVER SHOWN. It exists in this process only between the mint and
 * the composed message. It is not returned, not in a redirect, not in the
 * receipt cookie, not in an ops_audit row, not in a thrown error's text. What
 * the operator sees afterward is the receipt: From, To, Reply-To, Subject and
 * the Message-ID this module pins (`<uuid@from-domain>`, sent as the header by
 * the SMTP adapter; Resend assigns its own and the receipt says so).
 */

export const SEND_LINK_ACTIONS = ["send_link", "revoke_link"] as const;

/** The issue #66 runbook's test-tenant naming. The only tenants the `--not-a-real-owner` path accepts from the console. */
export const TEST_TENANT_PREFIX = "cr-test-";

export function isTestTenantSlug(slug: string): boolean {
  return slug.startsWith(TEST_TENANT_PREFIX) && slug.length > TEST_TENANT_PREFIX.length;
}

export type ReplyToStatus =
  | { readonly kind: "ok"; readonly address: string }
  | { readonly kind: "unset" }
  | { readonly kind: "malformed" };

/** `NORTHLIGHT_REPLY_TO`, as the CLI reads it, with unset and malformed told apart for the operator. */
export function replyToStatusOf(env: Readonly<Record<string, string | undefined>>): ReplyToStatus {
  const raw = env[REPLY_TO_ENV]?.trim() ?? "";
  if (raw === "") return { kind: "unset" };
  const address = watchedReplyTo(env);
  return address === null ? { kind: "malformed" } : { kind: "ok", address };
}

/** Which transport will carry the email, for the receipt. `outbox` is the dev fake (files mode), which delivers nothing. */
export type LinkTransport = "smtp" | "resend" | "outbox";

export interface PhotoLinkSendDeps {
  readonly backend: DataBackend;
  readonly tables: PhotoTables;
  readonly tenant: TenantFacts;
  readonly sender: PhotoEmailSender | null;
  readonly transport: LinkTransport | null;
  /** The From header the adapter puts on the email, `Name <address>`, or null for the dev outbox. */
  readonly from: string | null;
  readonly replyTo: ReplyToStatus;
  /** The claimed account's own address. The only recipient there is. */
  readonly recipient: (slug: string) => Promise<string | null>;
  /** Whether the INV-14 ruling's delivery conditions are met. Injected so a test can hold either side. */
  readonly realOwnerConditionsMet?: () => boolean;
  readonly now?: () => Date;
  readonly newMessageId?: (domain: string) => string;
}

export function defaultPhotoLinkSendDeps(env: Readonly<Record<string, string | undefined>> = process.env): PhotoLinkSendDeps {
  const backend = selectDataBackend();
  const status = transactionalSenderStatusOf(env);
  return {
    backend,
    tables: photoTablesFor(backend),
    tenant: storeTenantFacts(backend),
    sender: transactionalPhotoEmailSender(env),
    transport: status.kind === "smtp" ? "smtp" : status.kind === "resend" ? "resend" : status.kind === "absent" && backend !== "postgres" ? "outbox" : null,
    from: transactionalFromHeaderOf(env),
    replyTo: replyToStatusOf(env),
    recipient: accountAddress,
  };
}

// ---------------------------------------------------------------- preflight

export type SendLinkRefusal =
  | MintRefusal
  | "sample"
  | "no_sender"
  | "no_reply_to"
  | "malformed_reply_to"
  | "no_recipient"
  /** U2 and U7 are unmet and the tenant is not a `cr-test-` tenant: no console path. */
  | "real_owner_gate"
  /** A `cr-test-` tenant under the gate, sent without the operator's not-a-real-owner statement. */
  | "not_a_real_owner_unstated";

export interface LinkPlan {
  readonly slug: string;
  readonly businessName: string;
  readonly from: string | null;
  readonly to: string;
  readonly replyTo: string;
  readonly subject: string;
  readonly transport: LinkTransport;
  /** The real-owner gate holds, and this is a `cr-test-` tenant: a send needs the operator's statement. */
  readonly needsNotARealOwner: boolean;
}

export type Preflight = { readonly kind: "ready"; readonly plan: LinkPlan } | { readonly kind: "refused"; readonly reason: SendLinkRefusal };

const unmetConditions = () =>
  Object.entries(REAL_OWNER_LINK_CONDITIONS)
    .filter(([, met]) => !met)
    .map(([name]) => name);

/** The INV-14 conditions still false, by name, for the confirm page. */
export function unmetRealOwnerConditions(): string[] {
  return unmetConditions();
}

/**
 * Everything a send would check, read-only. The confirm page shows its answer;
 * the send runs it again on the POST, so nothing typed on the page between the
 * two can change who the email goes to.
 */
export async function preflightPhotoLink(slug: string, deps: PhotoLinkSendDeps): Promise<Preflight> {
  if (isSampleSlug(slug)) return { kind: "refused", reason: "sample" };
  const eligibility = await mintEligibility(slug, deps.tenant);
  if (eligibility.kind !== "eligible") return { kind: "refused", reason: eligibility.kind };

  const gate = deps.backend === "postgres" && !(deps.realOwnerConditionsMet ?? realOwnerConditionsMet)();
  if (gate && !isTestTenantSlug(slug)) return { kind: "refused", reason: "real_owner_gate" };

  if (!deps.sender || deps.transport === null) return { kind: "refused", reason: "no_sender" };
  if (deps.replyTo.kind === "unset") return { kind: "refused", reason: "no_reply_to" };
  if (deps.replyTo.kind === "malformed") return { kind: "refused", reason: "malformed_reply_to" };
  const to = await deps.recipient(slug);
  if (!to) return { kind: "refused", reason: "no_recipient" };

  return {
    kind: "ready",
    plan: {
      slug,
      businessName: (await deps.tenant.businessName(slug)) ?? slug,
      from: deps.from,
      to,
      replyTo: deps.replyTo.address,
      subject: LINK_EMAIL_SUBJECT,
      transport: deps.transport,
      needsNotARealOwner: gate,
    },
  };
}

// --------------------------------------------------------------------- send

/** What the operator sees after a send. Never the link. */
export interface LinkReceipt {
  readonly slug: string;
  readonly from: string | null;
  readonly to: string;
  readonly replyTo: string;
  readonly subject: string;
  /** The Message-ID header the SMTP adapter sent, or null when the transport assigns its own (Resend). */
  readonly messageId: string | null;
  readonly transport: LinkTransport;
  readonly sentAt: string;
  readonly expiresAt: string;
  readonly superseded: number;
  readonly notARealOwner: boolean;
}

export type SendLinkOutcome =
  | { readonly kind: "refused"; readonly reason: SendLinkRefusal }
  | { readonly kind: "sent"; readonly receipt: LinkReceipt }
  /** The link row exists and the email did not go. The link is live; the operator revokes it. */
  | { readonly kind: "not_sent"; readonly error: string; readonly expiresAt: string };

function domainOf(address: string): string {
  return address.slice(address.lastIndexOf("@") + 1).toLowerCase();
}

/** The address inside a `Name <address>` header, or the header itself. */
function addressOf(header: string): string {
  const m = /<([^<>]+)>\s*$/.exec(header);
  return (m ? m[1] : header) as string;
}

const defaultMessageId = (domain: string) => `<${randomUUID()}@${domain}>`;

/**
 * Mint and email one link for `slug`. The recipient is whatever
 * `deps.recipient` says the claimed account's address is; the caller cannot
 * pass one. `notARealOwner` is the confirm page's statement, honoured only for
 * a `cr-test-` tenant under the gate (the preflight refuses every other slug
 * there before this is read).
 */
export async function sendPhotoLink(
  slug: string,
  args: { readonly origin: string; readonly notARealOwner: boolean },
  deps: PhotoLinkSendDeps,
): Promise<SendLinkOutcome> {
  const pre = await preflightPhotoLink(slug, deps);
  if (pre.kind === "refused") return pre;
  const { plan } = pre;
  if (plan.needsNotARealOwner && !args.notARealOwner) return { kind: "refused", reason: "not_a_real_owner_unstated" };

  const now = deps.now ?? (() => new Date());
  const outcome = await mintPhotoLink(slug, { tables: deps.tables, tenant: deps.tenant, now });
  if (outcome.kind !== "minted") return { kind: "refused", reason: outcome.kind };

  // The SMTP adapter sends the pinned id as the Message-ID header; Resend's
  // body carries no custom header, so there the receipt says it was assigned.
  const domain = plan.from ? domainOf(addressOf(plan.from)) : "outbox.invalid";
  const messageId = plan.transport === "resend" ? null : (deps.newMessageId ?? defaultMessageId)(domain);
  const message = composeLinkEmail({
    to: plan.to,
    replyTo: plan.replyTo,
    businessName: plan.businessName,
    linkUrl: `${args.origin}/u/${outcome.token}`,
    ...(messageId ? { messageId } : {}),
  });
  // SG1: never mail about a made-up sample (docs/03 INV-10), at the send itself.
  refuseSampleTenant(slug, "transactional_email");
  try {
    await (deps.sender as PhotoEmailSender).send(message);
  } catch (err) {
    return { kind: "not_sent", error: thrownKind(err), expiresAt: outcome.expiresAt };
  }
  return {
    kind: "sent",
    receipt: {
      slug,
      from: plan.from,
      to: plan.to,
      replyTo: plan.replyTo,
      subject: message.data.subject,
      messageId,
      transport: plan.transport,
      sentAt: now().toISOString(),
      expiresAt: outcome.expiresAt,
      superseded: outcome.superseded,
      notARealOwner: plan.needsNotARealOwner && args.notARealOwner,
    },
  };
}

/** Every open link for the slug dies, as `photo-link --revoke`. */
export async function revokePhotoLinks(slug: string, deps: Pick<PhotoLinkSendDeps, "tables" | "now">): Promise<number> {
  const now = deps.now ?? (() => new Date());
  const { revoked } = await deps.tables.photoRequests.revokeOpen(slug, now().toISOString());
  return revoked;
}

// ------------------------------------------------------------ receipt cookie

/**
 * The receipt rides from the POST to the result page in a short-lived,
 * HttpOnly cookie scoped to the page's path, signed with the ops session
 * signing secret over this session's own cookie value, so it shows only to the
 * operator who sent it and cannot be forged. Never in the URL: the To address
 * is the customer's, and a URL lands in history and logs. It carries no link.
 */
export const RECEIPT_COOKIE = "ops_photo_link_receipt";
export const RECEIPT_COOKIE_PATH = "/ops/uploads/link";
export const RECEIPT_MAX_AGE_SECONDS = 600;
const RECEIPT_LABEL = "northlight-ops-photo-link-receipt:v1:";

function receiptMac(payload: string, sessionCookieValue: string, env: Readonly<Record<string, string | undefined>>): Buffer | null {
  const secret = (env[OPS_SESSION_SIGNING_SECRET_ENV] ?? "").trim();
  if (secret.length < OPS_SESSION_SIGNING_SECRET_MIN_LENGTH || sessionCookieValue === "") return null;
  return createHmac("sha256", secret).update(`${RECEIPT_LABEL}${sessionCookieValue}.${payload}`).digest();
}

export function sealReceipt(receipt: LinkReceipt, sessionCookieValue: string, env: Readonly<Record<string, string | undefined>> = process.env): string | null {
  const payload = Buffer.from(JSON.stringify(receipt), "utf8").toString("base64url");
  const mac = receiptMac(payload, sessionCookieValue, env);
  return mac ? `${payload}.${mac.toString("base64url")}` : null;
}

export function openReceipt(
  sealed: string | undefined,
  sessionCookieValue: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
): LinkReceipt | null {
  if (!sealed) return null;
  const dot = sealed.indexOf(".");
  if (dot <= 0) return null;
  const payload = sealed.slice(0, dot);
  const expected = receiptMac(payload, sessionCookieValue, env);
  if (!expected) return null;
  const presented = Buffer.from(sealed.slice(dot + 1), "base64url");
  if (presented.length !== expected.length || !timingSafeEqual(presented, expected)) return null;
  try {
    const value = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as LinkReceipt;
    return typeof value?.slug === "string" && typeof value.to === "string" ? value : null;
  } catch {
    return null;
  }
}
