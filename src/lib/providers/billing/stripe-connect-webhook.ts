/**
 * The Connect webhook (issue #174, ADR-0051): verify, then map. A separate
 * endpoint from the platform subscription webhook (ADR-0031), with its own
 * signing secret in STRIPE_CONNECT_WEBHOOK_SECRET. Stripe signs Connect
 * events (those about connected accounts) with the Connect endpoint's secret,
 * so a body signed under the platform secret is refused here, and the two
 * secrets must differ or nothing verifies.
 *
 * Event types acted on in this phase:
 *
 *   Stripe `type`                       ours                read from
 *   account.updated                     account.updated     envelope `account`, the
 *                                                           object's id and its
 *                                                           charges, payouts and
 *                                                           details flags
 *   account.application.deauthorized    account.disconnected  envelope `account`
 *
 * Any other type verifies and changes nothing. Only the capability flags are
 * kept: zod strips the business's name, email, address, bank and identity
 * fields from the account object before anything sees them.
 */

import { z } from "zod";
import { CONNECTED_ACCOUNT_ID, StripeAccountObject, snapshotOf, type ConnectedAccountSnapshot } from "./stripe-connect";
import { STRIPE_EVENT_ID } from "./stripe-webhook";
import { STRIPE_WEBHOOK_SECRET_ENV, verifyStripeSignature, type WebhookSignatureProblem } from "./webhook-signature";
import type { BillingEnv } from "./lifecycle";

export const STRIPE_CONNECT_WEBHOOK_SECRET_ENV = "STRIPE_CONNECT_WEBHOOK_SECRET";

export const HANDLED_CONNECT_EVENT_TYPES = Object.freeze(["account.updated", "account.application.deauthorized"] as const);

const ConnectEnvelope = z.object({
  id: z.string().regex(STRIPE_EVENT_ID),
  object: z.literal("event"),
  type: z.string().min(1).max(200),
  livemode: z.boolean(),
  created: z.number().int().nonnegative(),
  account: z.string().regex(CONNECTED_ACCOUNT_ID).optional(),
  data: z.object({ object: z.record(z.string(), z.unknown()) }),
});

export type ConnectEvent =
  | {
      readonly type: "account.updated";
      readonly eventId: string;
      readonly accountId: string;
      readonly occurredAt: Date;
      readonly snapshot: ConnectedAccountSnapshot;
    }
  | { readonly type: "account.disconnected"; readonly eventId: string; readonly accountId: string; readonly occurredAt: Date };

export type ConnectWebhookResult =
  | { readonly outcome: "refused"; readonly problem: WebhookSignatureProblem | "same_secret" | "not_an_event" | "live_mode" }
  | { readonly outcome: "ignored"; readonly eventId: string; readonly type: string }
  | { readonly outcome: "event"; readonly event: ConnectEvent };

/**
 * The secret this endpoint verifies under. Null (so every delivery is
 * refused) when it is unset, or when it equals the platform secret: one
 * secret for both endpoints would let a platform event pass as a Connect one.
 */
export function connectWebhookSecret(env: BillingEnv): string | null {
  const secret = (env[STRIPE_CONNECT_WEBHOOK_SECRET_ENV] ?? "").trim();
  if (secret === "") return null;
  if (secret === (env[STRIPE_WEBHOOK_SECRET_ENV] ?? "").trim()) return null;
  return secret;
}

export function readConnectWebhook(args: { readonly rawBody: Uint8Array | string; readonly signature: string | null; readonly env: BillingEnv; readonly now: Date }): ConnectWebhookResult {
  const configured = (args.env[STRIPE_CONNECT_WEBHOOK_SECRET_ENV] ?? "").trim();
  const secret = connectWebhookSecret(args.env);
  if (configured !== "" && secret === null) return { outcome: "refused", problem: "same_secret" };
  const verified = verifyStripeSignature({ rawBody: args.rawBody, header: args.signature, secret, now: args.now });
  if (!verified.ok) return { outcome: "refused", problem: verified.problem };

  let json: unknown;
  try {
    json = JSON.parse(typeof args.rawBody === "string" ? args.rawBody : new TextDecoder("utf-8", { fatal: true }).decode(args.rawBody));
  } catch {
    return { outcome: "refused", problem: "not_an_event" };
  }
  const envelope = ConnectEnvelope.safeParse(json);
  if (!envelope.success) return { outcome: "refused", problem: "not_an_event" };
  const e = envelope.data;
  // Test mode only in this phase (ADR-0051): a live event is refused before it is read.
  if (e.livemode) return { outcome: "refused", problem: "live_mode" };
  const occurredAt = new Date(e.created * 1000);

  if (e.type === "account.application.deauthorized") {
    if (!e.account) return { outcome: "refused", problem: "not_an_event" };
    return { outcome: "event", event: { type: "account.disconnected", eventId: e.id, accountId: e.account, occurredAt } };
  }
  if (e.type === "account.updated") {
    const account = StripeAccountObject.safeParse(e.data.object);
    if (!account.success || !e.account || account.data.id !== e.account) return { outcome: "refused", problem: "not_an_event" };
    return { outcome: "event", event: { type: "account.updated", eventId: e.id, accountId: e.account, occurredAt, snapshot: snapshotOf(account.data, e.livemode) } };
  }
  return { outcome: "ignored", eventId: e.id, type: e.type };
}
