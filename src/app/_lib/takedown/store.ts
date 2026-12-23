import { selectDataBackend, storeDb } from "@/app/_lib/data-backend";
import type { ThrottleRule, ThrottleVerdict } from "@/app/_lib/accounts/throttle";
import type { SitePhotoHoldsTable, TakedownRelationship, TakedownRequestsTable, TakedownScope } from "@/lib/providers/db";
import {
  TAKEDOWN_EMAIL_MAX,
  TAKEDOWN_MESSAGE_MAX,
  TAKEDOWN_NAME_MAX,
  TAKEDOWN_RELATIONSHIPS,
  TAKEDOWN_SCOPES,
  TAKEDOWN_TARGET_MAX,
} from "@/lib/providers/db/takedown-requests";
import { revokeIndexing } from "@/app/_lib/indexing/approve";
import { autoHold, holdsStore, mediaIdFromTarget, type AutoHoldOutcome } from "./holds";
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
 *
 * Issue #41, ADR-0055: the moment a request is stored, the site's index
 * approval is revoked (`noindex`, reason `takedown_request`, actor
 * `takedown:<request id>`), whoever sent it. Removal itself stays the
 * operator's Take offline, within 1 business day. The revoke never decides
 * the form's answer: the request is on record either way.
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

export type TakedownFieldError = "name" | "email" | "relationship" | "scope" | "target" | "message";

/** Issue #817: what the visitor typed, handed back with every answer but "sent", so the form keeps it. */
export type TakedownValues = Readonly<Record<TakedownFieldError, string>>;

export type TakedownSubmit =
  | { readonly status: "sent"; readonly scope: TakedownScope }
  | { readonly status: "invalid"; readonly errors: readonly TakedownFieldError[]; readonly values: TakedownValues }
  | { readonly status: "limited"; readonly values: TakedownValues }
  | { readonly status: "failed"; readonly values: TakedownValues };

export interface TakedownSubmitDeps {
  readonly store: () => TakedownRequestsTable;
  readonly throttle: (rules: readonly ThrottleRule[]) => Promise<ThrottleVerdict>;
  readonly client: string;
  /** Whether the slug names a tenant we hold. A request for any other slug is answered "sent" and stored nowhere. */
  readonly known: (slug: string) => Promise<boolean>;
  /** Omitted, `revokeIndexing` with reason `takedown_request`. Runs once the row is stored. */
  readonly noindex?: (slug: string, requestId: string, at: Date) => Promise<unknown>;
  /** Issue #257: the media ids this tenant draws now (served pages and owner gallery). Omitted, read from the served site. */
  readonly siteMediaIds?: (slug: string) => Promise<ReadonlySet<string>>;
  /** Omitted, this backend's photo holds. */
  readonly holds?: () => SitePhotoHoldsTable;
  /** Told how the automatic hold went, for tests and the log. */
  readonly onHold?: (outcome: AutoHoldOutcome | "not_resolved") => void;
  readonly now?: Date;
}

/** The ids a tenant's served pages and owner gallery draw now. Loaded on first use. */
async function defaultSiteMediaIds(slug: string): Promise<ReadonlySet<string>> {
  const [{ readServedSite }, { galleryShowingFor }, { mediaIdsIn }] = await Promise.all([
    import("@/app/_lib/sites/store"),
    import("@/app/_lib/photos/wiring"),
    import("@/app/_lib/photos/promote"),
  ]);
  const served = await readServedSite(slug);
  const ids = new Set(served ? mediaIdsIn(served.pages) : []);
  for (const id of await galleryShowingFor()(slug).catch(() => new Set<string>())) ids.add(id);
  return ids;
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

function isScope(value: string): value is TakedownScope {
  return (TAKEDOWN_SCOPES as readonly string[]).includes(value);
}

/** Validates, throttles and stores one request. Never stores for a filled honeypot or an unknown slug, and says "sent" either way. */
export async function submitTakedown(slug: string, form: FormData, deps: TakedownSubmitDeps): Promise<TakedownSubmit> {
  // A form from before #257 carries no scope: it was a whole-site request.
  const rawScope = form.has("scope") ? field(form, "scope") : "site";
  const scope: TakedownScope = isScope(rawScope) ? rawScope : "site";
  if (!SLUG.test(slug)) return { status: "sent", scope };
  if (field(form, TAKEDOWN_HONEYPOT) !== "") return { status: "sent", scope };

  const name = field(form, "name");
  const email = field(form, "email");
  const relationship = field(form, "relationship");
  // A posted textarea sends each line break as CRLF, but the box's `maxlength` counts it as one character.
  const message = field(form, "message").replaceAll("\r\n", "\n");
  const target = field(form, "target");
  const values: TakedownValues = { name, email, relationship, scope, target, message };
  const errors: TakedownFieldError[] = [];
  if (name.length < 1 || name.length > TAKEDOWN_NAME_MAX) errors.push("name");
  if (email.length > TAKEDOWN_EMAIL_MAX || !EMAIL.test(email)) errors.push("email");
  if (!isRelationship(relationship)) errors.push("relationship");
  if (!isScope(rawScope)) errors.push("scope");
  if (target.length > TAKEDOWN_TARGET_MAX || /[\r\n\0]/.test(target) || (scope !== "site" && target === "")) errors.push("target");
  if (message.length > TAKEDOWN_MESSAGE_MAX) errors.push("message");
  if (errors.length > 0) return { status: "invalid", errors, values };

  const verdict = await deps.throttle(takedownThrottleRules(deps.client, email));
  if (!verdict.ok) return { status: "limited", values };

  const at = deps.now ?? new Date();
  let requestId: string;
  let mediaId: string | null = null;
  try {
    if (!(await deps.known(slug))) return { status: "sent", scope };
    if (scope === "photo") {
      // Only an id this tenant draws now. A miss, or a read that fails, stores the request without one for ops.
      const candidate = mediaIdFromTarget(target);
      if (candidate !== null) {
        const drawn = await (deps.siteMediaIds ?? defaultSiteMediaIds)(slug).catch(() => new Set<string>());
        if (drawn.has(candidate)) mediaId = candidate;
      }
    }
    requestId = (
      await deps.store().insert(slug, {
        requesterName: name,
        requesterEmail: email,
        relationship: relationship as TakedownRelationship,
        message: message === "" ? null : message,
        at,
        scope,
        target: target === "" ? null : target,
        mediaId,
      })
    ).id;
  } catch {
    return { status: "failed", values };
  }
  if (scope === "photo") {
    // A photo request leaves the site up and indexed; the named photo is held when it resolved.
    const held = mediaId === null ? "not_resolved" : await autoHold(slug, requestId, mediaId, at, deps.holds ?? holdsStore);
    deps.onHold?.(held);
  } else {
    try {
      await (deps.noindex ?? ((s, id, when) => revokeIndexing(s, `takedown:${id}`, "takedown_request", { now: () => when })))(slug, requestId, at);
    } catch {
      // The request is stored; the revoke is retried by Take offline, which revokes again.
    }
  }
  console.log(`[takedown] ${at.toISOString()} ${scope}`);
  return { status: "sent", scope };
}
