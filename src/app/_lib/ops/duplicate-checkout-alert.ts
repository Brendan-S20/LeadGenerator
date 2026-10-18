import { buildDuplicateCheckoutAlert, transactionalEmailFromEnv, type EmailMessage } from "@/lib/providers/email";
import { appendProcessedEventKey, defaultStoreRoot, loadSubscription, type StoreRoot } from "@/app/_lib/billing/store";
import { refuseSampleTenant } from "@/app/_lib/samples/refuse";
import { thrownKind } from "./write-audit";

/**
 * Issue #38: a second checkout for one tenant was paid while its plan was
 * active or past due. The webhook refuses to apply it (`duplicate_checkout`,
 * `src/app/_lib/billing/webhook.ts`), so no plan moves, but the money was
 * taken. This sends one `ops_alert` to `OPS_ALERT_TO` (the support inbox,
 * docs/12-go-live.md 3e) naming the tenant and both checkout session ids, from the webhook delivery
 * itself, so it goes out within seconds of Stripe's event. Brendan refunds and
 * cancels the second one in Stripe (docs/12-go-live.md, 5a).
 *
 * One alert per duplicate session. After a send, the key
 * `ops_alert:duplicate_checkout:<session id>` is added to the tenant's
 * grow-only `processedEventKeys` ledger; a replayed delivery, or Stripe's
 * retry of it, finds it and sends nothing. The key is written after the
 * send, so a failed send leaves none and the retry sends it.
 *
 * Any outcome but `sent` or `already_sent` is a failure the caller makes
 * visible: the route answers 500, so Stripe retries and its dashboard shows
 * the failed delivery, and one log line names the class (never an address).
 */

export const duplicateAlertKey = (duplicateSessionId: string): string => `ops_alert:duplicate_checkout:${duplicateSessionId}`;

export interface DuplicateCheckoutFinding {
  readonly slug: string;
  readonly planSessionId: string | null;
  readonly duplicateSessionId: string;
  readonly eventId: string | null;
  readonly live: boolean;
}

export type DuplicateAlertOutcome =
  | { readonly status: "sent" }
  | { readonly status: "already_sent" }
  | { readonly status: "no_recipient" }
  | { readonly status: "no_sender" }
  | { readonly status: "send_failed"; readonly error: string };

export interface DuplicateAlertDeps {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly now: () => Date;
  /** The transactional sender, or null when none can deliver. */
  readonly sender: (env: Readonly<Record<string, string | undefined>>) => { send(message: EmailMessage): Promise<void> } | null;
  readonly log: (line: string) => void;
  readonly root?: StoreRoot;
}

export function defaultDuplicateAlertDeps(): DuplicateAlertDeps {
  return {
    env: process.env,
    now: () => new Date(),
    sender: (env) => transactionalEmailFromEnv(env),
    log: (line) => console.error(line),
  };
}

export async function alertDuplicateCheckout(finding: DuplicateCheckoutFinding, deps: DuplicateAlertDeps): Promise<DuplicateAlertOutcome> {
  const root = deps.root ?? defaultStoreRoot();
  const key = duplicateAlertKey(finding.duplicateSessionId);
  const record = await loadSubscription(finding.slug, root);
  if (record.processedEventKeys.includes(key)) return { status: "already_sent" };

  const message = buildDuplicateCheckoutAlert(
    {
      kind: "duplicate_checkout",
      slug: finding.slug,
      planSessionId: finding.planSessionId,
      duplicateSessionId: finding.duplicateSessionId,
      eventId: finding.eventId,
      live: finding.live,
      detectedAt: deps.now(),
    },
    deps.env,
  );
  if (message === null) {
    deps.log(`[billing] duplicate checkout alert not sent: OPS_ALERT_TO is not set (${finding.slug} ${finding.duplicateSessionId})`);
    return { status: "no_recipient" };
  }
  const sender = deps.sender(deps.env);
  if (sender === null) {
    deps.log(`[billing] duplicate checkout alert not sent: no transactional sender (${finding.slug} ${finding.duplicateSessionId})`);
    return { status: "no_sender" };
  }
  // SG1: no alert about a made-up sample. The webhook refused its events
  // before this point already.
  refuseSampleTenant(finding.slug, "transactional_email");
  try {
    await sender.send(message);
  } catch (err) {
    const error = thrownKind(err);
    deps.log(`[billing] duplicate checkout alert send failed: ${error} (${finding.slug} ${finding.duplicateSessionId})`);
    return { status: "send_failed", error };
  }
  await appendProcessedEventKey(finding.slug, key, root);
  return { status: "sent" };
}
