import { buildProductionErrorAlert, transactionalEmailFromEnv, type EmailMessage, type ProductionErrorFailure } from "@/lib/providers/email";
import { takeSlot, takeSlots, type ThrottleVerdict } from "@/app/_lib/accounts/throttle";
import { thrownKind } from "./write-audit";

/**
 * Issue #57: nobody hears about a production error unless they read the
 * Vercel logs. Each failure below sends one ops alert to `OPS_ALERT_TO`, at
 * most once an hour per failure kind, so a loop cannot flood the inbox. A
 * caller that passes a `scope` (the refund alert: the shop) gets its own hour
 * per kind, reason and scope, with a ceiling per kind and reason across scopes:
 *
 *   stripe_webhook    `/api/billing/stripe` answering 5xx after the signature check
 *   generation        a site generation recorded as failed
 *   publish           a publish that threw (not a refusal such as the launch hold)
 *   unpublish         an unpublish whose write failed
 *   magic_link_email  a sign-in email that did not send
 *   receipt_email     a receipt email that did not send
 *   cron              a scheduled job answering anything but 200 (its 404 refusal aside)
 *   shop_refund_unmatched  a shop refund answered 200 with no order to apply it to
 *   shop_owner_email  a paid shop order whose owner email is still unsent
 *   shop_refund_summary  the 6-hourly count of shop refunds noted with no order
 *   shop_order_refused  a paid shop order the database refused, at once and in the 6-hourly count
 *
 * The alert carries identifiers only: the failure, the route, the tenant slug
 * when there is one, the error's class (never its message) and the time,
 * rendered in Eastern by the provider.
 *
 * It runs only on a Vercel deployment (`VERCEL_ENV` production or preview), so
 * local runs and tests never send, and a forced failure on a preview
 * deployment can be checked end to end. The hourly limit is a throttle slot
 * (`takeSlot`, the same insert-if-absent store the sign-in throttle uses), so
 * it holds across every instance. It never throws: a failure to alert is one
 * log line, and the failure it was about goes on as it would have.
 */

export type ErrorAlertOutcome =
  | { readonly status: "sent" }
  | { readonly status: "not_deployed" }
  | { readonly status: "throttled" }
  | { readonly status: "no_recipient" }
  | { readonly status: "no_sender" }
  | { readonly status: "send_failed"; readonly error: string };

export interface ErrorAlertInput {
  readonly failure: ProductionErrorFailure;
  /** A fixed route or job path, e.g. `/api/billing/stripe`. */
  readonly route: string;
  readonly slug?: string | null;
  /** The thrown value, or a status like `http_500`; only its class is sent. */
  readonly error?: unknown;
  /** Whose alert this is (a tenant slug or account id). Hashed into the throttle key, never sent. */
  readonly scope?: string;
  /** The Stripe event to resend. */
  readonly eventId?: string;
  /** Orders and shops the alert stands for. */
  readonly orders?: number;
  readonly shops?: number;
  /** A refused order Stripe is still sending; one whose order row is stored but unfinished. */
  readonly retrying?: boolean;
  readonly incomplete?: boolean;
  /** A saved order whose stock is not lowered; in the summary, how many of the orders are those. */
  readonly stockPending?: boolean;
  readonly unstocked?: number;
  /** Refunds and connected accounts the alert stands for. */
  readonly refunds?: number;
  readonly accounts?: number;
}

export interface ErrorAlertDeps {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly now: () => Date;
  readonly slot: (failure: ProductionErrorFailure, now: Date, scoped?: { readonly reason: string; readonly scope: string }) => Promise<ThrottleVerdict>;
  readonly sender: (env: Readonly<Record<string, string | undefined>>) => { send(message: EmailMessage): Promise<void> } | null;
  readonly log: (line: string) => void;
}

/** One alert per failure kind (or per kind, reason and scope) per hour, across every instance. */
export const ERROR_ALERT_WINDOW_SECONDS = 3600;
/** The most scoped alerts of one kind and reason in an hour, so many scopes cannot flood the inbox. */
export const ERROR_ALERT_SCOPED_CEILING = 10;

export function defaultErrorAlertDeps(): ErrorAlertDeps {
  return {
    env: process.env,
    now: () => new Date(),
    slot: (failure, now, scoped) => {
      const windowSeconds = ERROR_ALERT_WINDOW_SECONDS;
      if (!scoped) return takeSlot({ key: `ops-error:${failure}`, limit: 1, windowSeconds }, { now });
      const reason = `ops-error:${failure}:${scoped.reason}`;
      // The scope first: a scope already heard from this hour does not use up the ceiling.
      return takeSlots([{ key: `${reason}:${scoped.scope}`, limit: 1, windowSeconds }, { key: reason, limit: ERROR_ALERT_SCOPED_CEILING, windowSeconds }], { now });
    },
    sender: (env) => transactionalEmailFromEnv(env),
    log: (line) => console.error(line),
  };
}

const SLUG = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;

/** The error's class for the alert: a status code string as given, else the thrown value's class and kind. */
function errorClassOf(error: unknown): string {
  if (typeof error === "string" && /^[A-Za-z][A-Za-z0-9_.]{0,63}$/.test(error)) return error;
  const kind = thrownKind(error);
  return /^[A-Za-z][A-Za-z0-9_.]{0,63}$/.test(kind) ? kind : "Error";
}

export async function alertProductionError(input: ErrorAlertInput, deps: ErrorAlertDeps = defaultErrorAlertDeps()): Promise<ErrorAlertOutcome> {
  try {
    const deployed = deps.env.VERCEL_ENV === "production" || deps.env.VERCEL_ENV === "preview";
    if (!deployed) return { status: "not_deployed" };
    const at = deps.now();
    const slug = typeof input.slug === "string" && SLUG.test(input.slug) ? input.slug : null;
    const errorClass = errorClassOf(input.error);
    const message = buildProductionErrorAlert(
      {
        kind: "production_error",
        failure: input.failure,
        route: input.route,
        slug,
        errorClass,
        at,
        ...(input.eventId === undefined ? {} : { eventId: input.eventId }),
        ...(input.orders === undefined ? {} : { orders: input.orders }),
        ...(input.shops === undefined ? {} : { shops: input.shops }),
        ...(input.retrying === undefined ? {} : { retrying: input.retrying }),
        ...(input.incomplete === undefined ? {} : { incomplete: input.incomplete }),
        ...(input.stockPending === undefined ? {} : { stockPending: input.stockPending }),
        ...(input.unstocked === undefined ? {} : { unstocked: input.unstocked }),
        ...(input.refunds === undefined ? {} : { refunds: input.refunds }),
        ...(input.accounts === undefined ? {} : { accounts: input.accounts }),
      },
      deps.env,
    );
    if (message === null) {
      deps.log(`[ops] ${input.failure} alert not sent: OPS_ALERT_TO is not set`);
      return { status: "no_recipient" };
    }
    const sender = deps.sender(deps.env);
    if (sender === null) {
      deps.log(`[ops] ${input.failure} alert not sent: no transactional sender`);
      return { status: "no_sender" };
    }
    // The slot last, so an alert that could never send does not spend the hour.
    const scoped = input.scope === undefined ? undefined : { reason: errorClass, scope: input.scope };
    if (!(await deps.slot(input.failure, at, scoped)).ok) return { status: "throttled" };
    await sender.send(message);
    return { status: "sent" };
  } catch (err) {
    const error = thrownKind(err);
    deps.log(`[ops] ${input.failure} alert send failed: ${error}`);
    return { status: "send_failed", error };
  }
}

/**
 * The cron routes' wrapper: the handler's own answer, unchanged, with an alert
 * when it is not 200. A 404 is the cron secret refusing a caller who is not
 * Vercel's scheduler (every cron handler answers its refusal that way and
 * uses 404 for nothing else), which is the gate working, so it does not
 * alert. A throw alerts and is thrown again.
 */
export async function withCronAlert(route: string, run: () => Promise<Response>, alert: (input: ErrorAlertInput) => Promise<unknown> = alertProductionError): Promise<Response> {
  let res: Response;
  try {
    res = await run();
  } catch (err) {
    await alert({ failure: "cron", route, error: err });
    throw err;
  }
  if (res.status !== 200 && res.status !== 404) await alert({ failure: "cron", route, error: `http_${res.status}` });
  return res;
}
