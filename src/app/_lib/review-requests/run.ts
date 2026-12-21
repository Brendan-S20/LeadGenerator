import { loadSubscription } from "@/app/_lib/billing/store";
import { loadProspect } from "@/app/_lib/sites/store";
import { selectDataBackend, storeDb } from "@/app/_lib/data-backend";
import { suppressionGate } from "@/app/_lib/suppression/store";
import { unsubscribeComposeDeps } from "@/app/api/unsubscribe/token";
import { isSampleRecord } from "@/lib/schemas/sample";
import { refuseSampleTenant } from "@/app/_lib/samples/refuse";
import { isSampleSlug } from "@/lib/pipeline/fixture-samples";
import {
  composeOutbound,
  fakeOutboundEmailProvider,
  normalizeEmail,
  readPostalAddress,
  readReviewSmtpConfig,
  smtpOutboundEmailProvider,
  type OutboundEmailProvider,
  type OutboundMessage,
  type OutboundProspect,
  type OutboundTemplateInput,
  type ReviewSmtpSeam,
} from "@/lib/providers/outbound";
import type { ReviewCustomersTable, ReviewSendOutcome } from "@/lib/providers/db/types";
import { pgHelpersOf } from "@/lib/providers/db/postgres";
import { REVIEW_REQUESTS_ENABLED } from "./flag";
import { postgresReviewMessageIds, type ReviewMessageIds } from "./message-ids";
import { reviewLinkFor } from "./link";
import { profileReviewUriFor } from "./profile-link";
import { REVIEW_SEND_WINDOW_MS, reviewCustomersStore, reviewPlanAllows } from "./store";

/**
 * Issue #65: the review request cron's work. Each run reads what is due across
 * tenants (requests never claimed, for customers added in the last 30 days;
 * reminders 7 days after a sent request, within 30 days of it), and for each:
 *
 *   1. checks the tenant may send now: the plan carries the feature, the
 *      record is not a sample, a Place ID makes a review link, and the
 *      business has a name, a postal address in its confirmed facts (it is
 *      the CAN-SPAM sender), and an owner address for Reply-To. A reminder
 *      the owner canceled is not due at all. A tenant that
 *      cannot send is skipped and nothing is written; its rows wait;
 *   2. composes the message, which carries the advertisement line, the
 *      postal address and the one-click unsubscribe (INV-25). A live sender
 *      will not carry unapproved copy, so that item is skipped here, before
 *      any claim, and no customer's one send is used up on a refusal. Items
 *      whose template is approved still go. A run that could send nothing
 *      for this reason reports `not_configured`, why `copy`. A message the
 *      composer refuses (a name it will not carry) is counted as `refused`,
 *      never claimed, and is not a send failure: it waits, and stays refused
 *      each hour until the owner fixes it or its 30 days pass;
 *   3. claims the step, a conditional write of its time. Only the one run
 *      whose write matched sends; a racing run gets false and moves on. A
 *      claimed step is never sent again, whatever happens next: at most once,
 *      never twice;
 *   4. sends through the outbound provider. The provider asks the suppression
 *      list inside `send()` on every call, keyed by address alone, so an
 *      unsubscribe from any tenant's email stops this one too;
 *   5. records the outcome once: sent, suppressed, or failed. A failed send
 *      is not retried.
 *
 * Every customer gets the same template with the same words (INV-4). Nothing
 * here reads anything about the customer but the name and the address.
 */

export const REVIEW_RUN_LIMIT = 100;

/** The from address for review requests. Its own sending domain: never the transactional one (INV-8, ADR-0042). */
export const REVIEW_FROM_ENV = "REVIEW_REQUEST_FROM_ADDRESS";
/** The one domain set up for review requests. The from address must be on exactly this domain. */
export const REVIEW_DOMAIN_ENV = "REVIEW_REQUEST_SENDING_DOMAIN";
/** Cold prospecting sending domains, comma separated. None may share a registered domain with the review domain. */
export const PROSPECT_DOMAINS_ENV = "OUTBOUND_PROSPECT_DOMAINS";
/** The transactional sender's env name, read only to refuse a from address on its domain. Not an import: INV-8. */
const TRANSACTIONAL_FROM_ENV = "NORTHLIGHT_SMTP_FROM";
/** The control plane origin the unsubscribe link is served from. */
export const REVIEW_ORIGIN_ENV = "NORTHLIGHT_CONTROL_ORIGIN";

export interface ReviewTenantContext {
  readonly available: boolean;
  readonly businessName: string | null;
  /** The business's postal address from its confirmed facts: street, city, state and ZIP, or null. */
  readonly businessAddress: string | null;
  readonly replyTo: string | null;
  readonly reviewUrl: string | null;
  readonly prospect: OutboundProspect;
}

export type ReviewRunOutcome =
  | { readonly status: "disabled" }
  | { readonly status: "not_configured"; readonly why: "sender" | "from_address" | "postal_address" | "origin" | "copy" }
  | { readonly status: "ran"; readonly sent: number; readonly suppressed: number; readonly failed: number; readonly refused: number; readonly skipped: number };

export interface ReviewRunDeps {
  readonly enabled: boolean;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly table: Pick<ReviewCustomersTable, "listForOpsDue" | "claim" | "record">;
  readonly provider: OutboundEmailProvider | null;
  readonly tenant: (slug: string) => Promise<ReviewTenantContext | null>;
  readonly compose: (input: OutboundTemplateInput, origin: string) => Promise<OutboundMessage>;
  readonly now: () => Date;
  readonly limit?: number;
  /** Where each accepted send's Message-ID and recipient are kept, for bounce handling. Best effort. */
  readonly messages?: ReviewMessageIds | null;
}

const ADDRESS = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const domainOf = (address: string) => address.slice(address.lastIndexOf("@") + 1);
/**
 * The registered domain, as the last two labels. Close enough for the domains
 * we would register (.app, .com, .co); a two-label public suffix such as
 * .co.uk would compare too broadly, which errs toward refusing.
 */
const registeredOf = (domain: string) => domain.split(".").slice(-2).join(".");

/**
 * The from address, or null. Compliance ruling on #65, gate 6 (INV-8): it is
 * on exactly the one review domain, the transactional sender is configured
 * and on a different registered domain, and no cold prospecting domain shares
 * the review domain's registered domain.
 */
export function reviewFromAddress(env: Readonly<Record<string, string | undefined>>): string | null {
  const from = normalizeEmail(env[REVIEW_FROM_ENV] ?? "");
  const domain = (env[REVIEW_DOMAIN_ENV] ?? "").trim().toLowerCase();
  if (!ADDRESS.test(from) || domain === "" || domainOf(from) !== domain) return null;
  const transactional = normalizeEmail(env[TRANSACTIONAL_FROM_ENV] ?? "");
  if (!ADDRESS.test(transactional) || registeredOf(domainOf(transactional)) === registeredOf(domain)) return null;
  const prospect = (env[PROSPECT_DOMAINS_ENV] ?? "")
    .split(",")
    .map((d) => d.trim().toLowerCase())
    .filter((d) => d !== "");
  if (prospect.some((d) => registeredOf(d) === registeredOf(domain))) return null;
  return from;
}

/** One line from the confirmed facts, or null when any part is missing. */
export function businessAddressOf(facts: { readonly street?: string; readonly city?: string; readonly region?: string; readonly postalCode?: string }): string | null {
  const parts = [facts.street, facts.city, facts.region, facts.postalCode].map((p) => p?.trim() ?? "");
  if (parts.some((p) => p === "")) return null;
  return `${parts[0]}, ${parts[1]}, ${parts[2]} ${parts[3]}`;
}

function originOf(env: Readonly<Record<string, string | undefined>>): string | null {
  const raw = env[REVIEW_ORIGIN_ENV]?.trim() ?? "";
  try {
    const url = new URL(raw);
    return url.protocol === "https:" || url.hostname === "localhost" ? url.origin : null;
  } catch {
    return null;
  }
}

export async function runReviewRequests(deps: ReviewRunDeps): Promise<ReviewRunOutcome> {
  if (!deps.enabled) return { status: "disabled" };
  if (!deps.provider) return { status: "not_configured", why: "sender" };
  const fromAddress = reviewFromAddress(deps.env);
  if (!fromAddress) return { status: "not_configured", why: "from_address" };
  try {
    readPostalAddress(deps.env);
  } catch {
    return { status: "not_configured", why: "postal_address" };
  }
  const origin = originOf(deps.env);
  if (!origin) return { status: "not_configured", why: "origin" };

  const now = deps.now();
  const since = new Date(now.getTime() - REVIEW_SEND_WINDOW_MS);
  const due = await deps.table.listForOpsDue({ now, addedSince: since, sentSince: since }, deps.limit ?? REVIEW_RUN_LIMIT);
  const contexts = new Map<string, Promise<ReviewTenantContext | null>>();
  const contextFor = (slug: string) => {
    let found = contexts.get(slug);
    if (!found) {
      found = deps.tenant(slug).catch(() => null);
      contexts.set(slug, found);
    }
    return found;
  };

  const counts = { sent: 0, suppressed: 0, failed: 0, refused: 0, skipped: 0 };
  let unapproved = 0;
  for (const item of due) {
    const ctx = await contextFor(item.slug);
    if (!ctx || !ctx.available || ctx.prospect.sample !== false || isSampleSlug(item.slug) || !ctx.businessName || !ctx.businessAddress || !ctx.replyTo || !ctx.reviewUrl) {
      counts.skipped++;
      continue;
    }
    let message: OutboundMessage;
    try {
      message = await deps.compose(
        {
          template: item.step === "request" ? "review_request" : "review_reminder",
          to: item.email,
          data: {
            customerName: item.name,
            businessName: ctx.businessName,
            reviewUrl: ctx.reviewUrl,
            businessAddress: ctx.businessAddress,
            sender: { fromName: `${ctx.businessName} via CustomerReady`, fromAddress, replyTo: ctx.replyTo },
          },
        },
        origin,
      );
    } catch {
      // Nothing claimed: a name the composer refuses waits, and the run counts it as refused, not failed.
      counts.refused++;
      continue;
    }
    if (deps.provider.live && message.copyStatus !== "approved") {
      unapproved++;
      counts.skipped++;
      continue;
    }
    if (!(await deps.table.claim(item.slug, item.id, item.step, deps.now()))) {
      counts.skipped++;
      continue;
    }
    let outcome: ReviewSendOutcome;
    try {
      // The belt (issue #43): a sample slug or record never reaches the sender, whatever the context said.
      refuseSampleTenant(item.slug, "outbound", ctx.prospect);
      const result = await deps.provider.send({ message, recipientSource: "owner_customer", prospect: ctx.prospect });
      outcome = result.sent ? "sent" : "suppressed";
      if (result.sent && deps.messages) {
        // Best effort: a failed write never changes the send's outcome or retries it.
        await deps.messages.record(item.slug, item.id, item.step, result.messageId, item.email).catch(() => false);
      }
    } catch {
      outcome = "failed";
    }
    await deps.table.record(item.slug, item.id, item.step, outcome).catch(() => false);
    counts[outcome]++;
  }
  if (unapproved > 0 && counts.sent + counts.suppressed + counts.failed === 0) return { status: "not_configured", why: "copy" };
  return { status: "ran", ...counts };
}

/** One tenant's sending context, from its own records. */
export async function reviewTenantContext(slug: string): Promise<ReviewTenantContext | null> {
  const [prospect, subscription, placeId, profileUri] = await Promise.all([loadProspect(slug), loadSubscription(slug), reviewCustomersStore().placeIdOf(slug), profileReviewUriFor(slug)]);
  if (!prospect) return null;
  const replyTo = normalizeEmail(subscription.ownerEmail ?? "");
  return {
    available: reviewPlanAllows(subscription),
    businessName: prospect.facts.displayName?.trim() || null,
    businessAddress: businessAddressOf(prospect.facts),
    replyTo: ADDRESS.test(replyTo) ? replyTo : null,
    reviewUrl: reviewLinkFor(placeId, profileUri),
    prospect: { sample: isSampleRecord(prospect.facts) },
  };
}

/**
 * The provider. Files mode: always the fake transport, which writes to
 * data/outbound-outbox/ behind the same suppression gate. Postgres mode: the
 * SMTP sender (issue #475) when its own settings are complete, otherwise
 * none, and the run reports `not_configured` and sends nothing. Building it
 * opens no connection. `seam` is for tests.
 */
export function reviewOutboundProvider(env: Readonly<Record<string, string | undefined>> = process.env, seam?: ReviewSmtpSeam): OutboundEmailProvider | null {
  if (selectDataBackend() === "files") return fakeOutboundEmailProvider({ gate: suppressionGate() });
  const smtp = readReviewSmtpConfig(env);
  return smtp.status === "complete" ? smtpOutboundEmailProvider(smtp.config, suppressionGate(), seam) : null;
}

export function defaultReviewRunDeps(): ReviewRunDeps {
  return {
    enabled: REVIEW_REQUESTS_ENABLED,
    env: process.env,
    table: reviewCustomersStore(),
    provider: reviewOutboundProvider(),
    tenant: reviewTenantContext,
    compose: (input, origin) => composeOutbound(input, unsubscribeComposeDeps(origin)),
    now: () => new Date(),
    messages: messageIdsStore(),
  };
}

function messageIdsStore(): ReviewMessageIds | null {
  if (selectDataBackend() !== "postgres") return null;
  const h = pgHelpersOf(storeDb());
  return h ? postgresReviewMessageIds(h) : null;
}
