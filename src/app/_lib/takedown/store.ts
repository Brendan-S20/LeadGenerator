import { selectDataBackend, storeDb } from "@/app/_lib/data-backend";
import type { ThrottleRule, ThrottleVerdict } from "@/app/_lib/accounts/throttle";
import type { TakedownRelationship, TakedownRequestsTable } from "@/lib/providers/db";
import { TAKEDOWN_EMAIL_MAX, TAKEDOWN_MESSAGE_MAX, TAKEDOWN_NAME_MAX, TAKEDOWN_RELATIONSHIPS } from "@/lib/providers/db/takedown-requests";
import { memoryTakedownRequests } from "./memory";

/**
 * Issue #98, item 5: a business asks us to take its outreach site down. The
 * public form at /takedown/<slug> stores one row; ops sees it in the queue at
 * /ops/takedowns and honors it with Take offline on the prospect page, which
 * closes the slug's open requests.
 *
 * The form is open to anyone who reaches an outreach site, so it is
 * throttled per client and per address, carries a honeypot, and says the same
 * thing whether or not the slug is a real outreach site, so it cannot be used
 * to learn which businesses we have built.
 */

export function takedownStore(): TakedownRequestsTable {
  return selectDataBackend() === "postgres" ? storeDb().takedownRequests : memoryTakedownRequests();
}

export const TAKEDOWN_PER_CLIENT_PER_HOUR = 5;
export const TAKEDOWN_PER_EMAIL_PER_HOUR = 3;

export function takedownThrottleRules(client: string, email: string): readonly ThrottleRule[] {
  return [
    { key: `takedown:client:${client}`, limit: TAKEDOWN_PER_CLIENT_PER_HOUR, windowSeconds: 3600 },
    { key: `takedown:email:${email.trim().toLowerCase()}`, limit: TAKEDOWN_PER_EMAIL_PER_HOUR, windowSeconds: 3600 },
  ];
}

export type TakedownFieldError = "name" | "email" | "relationship" | "message";

export type TakedownSubmit =
  | { readonly status: "sent" }
  | { readonly status: "invalid"; readonly errors: readonly TakedownFieldError[] }
  | { readonly status: "limited" }
  | { readonly status: "failed" };

export interface TakedownSubmitDeps {
  readonly store: () => TakedownRequestsTable;
  readonly throttle: (rules: readonly ThrottleRule[]) => Promise<ThrottleVerdict>;
  readonly client: string;
  /** Whether the slug names a tenant we hold. A request for any other slug is answered "sent" and stored nowhere. */
  readonly known: (slug: string) => Promise<boolean>;
  readonly now?: Date;
}

/** The honeypot field. Off screen on the form; a person never fills it. */
export const TAKEDOWN_HONEYPOT = "company_url";

const SLUG = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const field = (form: FormData, name: string): string => {
  const v = form.get(name);
  return typeof v === "string" ? v.trim() : "";
};

function isRelationship(value: string): value is TakedownRelationship {
  return (TAKEDOWN_RELATIONSHIPS as readonly string[]).includes(value);
}

/** Validates, throttles and stores one request. Never stores for a filled honeypot or an unknown slug, and says "sent" either way. */
export async function submitTakedown(slug: string, form: FormData, deps: TakedownSubmitDeps): Promise<TakedownSubmit> {
  if (!SLUG.test(slug)) return { status: "sent" };
  if (field(form, TAKEDOWN_HONEYPOT) !== "") return { status: "sent" };

  const name = field(form, "name");
  const email = field(form, "email");
  const relationship = field(form, "relationship");
  const message = field(form, "message");
  const errors: TakedownFieldError[] = [];
  if (name.length < 1 || name.length > TAKEDOWN_NAME_MAX) errors.push("name");
  if (email.length > TAKEDOWN_EMAIL_MAX || !EMAIL.test(email)) errors.push("email");
  if (!isRelationship(relationship)) errors.push("relationship");
  if (message.length > TAKEDOWN_MESSAGE_MAX) errors.push("message");
  if (errors.length > 0) return { status: "invalid", errors };

  const verdict = await deps.throttle(takedownThrottleRules(deps.client, email));
  if (!verdict.ok) return { status: "limited" };

  try {
    if (!(await deps.known(slug))) return { status: "sent" };
    await deps.store().insert(slug, {
      requesterName: name,
      requesterEmail: email,
      relationship: relationship as TakedownRelationship,
      message: message === "" ? null : message,
      at: deps.now ?? new Date(),
    });
  } catch {
    return { status: "failed" };
  }
  console.log(`[takedown] ${(deps.now ?? new Date()).toISOString()}`);
  return { status: "sent" };
}
