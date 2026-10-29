import { NextResponse, type NextRequest } from "next/server";
import { loadSubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import { hasDialablePhone, publishOutreach, type OutreachOutcome } from "@/app/_lib/publish/outreach";
import { readPublishable } from "@/app/_lib/publish/pages";
import { OPERATOR_UNPUBLISH_CAUSES, publishSite, unpublishTenant, type OperatorUnpublishCause, type PublishOutcome, type UnpublishOutcome } from "@/app/_lib/publish/publish";
import { takedownStore } from "@/app/_lib/takedown/store";
import { refusalBody } from "@/app/_lib/preview-gate";
import type { ResolvedOpsSession } from "./accounts-db";
import { isSameOrigin, verifyOpsCsrf } from "./csrf";
import { OPS_SESSION_COOKIE } from "./gate";
import { originOf } from "./session-cookie";
import { recordOpsAudit, withAuditFlag } from "./write-audit";

/**
 * The operator's Publish and Take offline (issue #98, the ADR-0034 amendment,
 * INV-28 clause 5 allowlist). Reached only from
 * `src/app/control/ops/publishing/act/route.ts`, whose first statement is
 * `requireWriteOperator()`; this function receives the resolved, live,
 * write-capable operator and never re-derives capability. A read-only session
 * gets the 404 at the route and mutates nothing.
 *
 * Both verbs change what the public sees, so both take the TYPED-SLUG
 * confirm: a mismatch writes nothing and comes back to the prospect page.
 * CSRF (origin plus the per-session token) is checked first.
 *
 *   publish       Unclaimed (subscription `none`): the outreach publish,
 *                 `publishOutreach`, with no plan and no owner review.
 *                 Claimed: the owner's path, `publishSite`, which needs the
 *                 owner's current review of these exact bytes, so ops can
 *                 republish after a fix only when the owner has reviewed it,
 *                 never over a stale review. Both refuse `launch_hold` while
 *                 `PUBLISH_LIVE` is false, and both refuse a site with no
 *                 dialable phone (#54). The actor is `operator:<id>`.
 *
 *   take_offline  `unpublishTenant` with `operator_hold` or
 *                 `owner_takedown_request`. Billing is not read or written:
 *                 a paying owner's plan carries on, and only the public host
 *                 goes back behind the share token. A take-down request
 *                 honored this way closes the slug's open requests.
 *
 * One `ops_audit` row per publish attempt that reached the publish step
 * (published or refused, since a refusal writes its own ledger row) and per
 * site taken offline. A typed-slug mismatch, a bad body and a site that was
 * not live write nothing and record nothing.
 */

export const PUBLISH_WRITE_ACTIONS = ["publish", "take_offline"] as const;
export type PublishWriteAction = (typeof PUBLISH_WRITE_ACTIONS)[number];

export const PUBLISH_AUDIT = { publish: "site.publish", takeOffline: "site.take_offline" } as const;

const SLUG = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
const MAX_BODY_BYTES = 4096;

export interface PublishWriteDeps {
  readonly subscription: (slug: string) => Promise<Pick<SubscriptionRecord, "state">>;
  readonly outreach: (slug: string, actor: string) => Promise<OutreachOutcome>;
  readonly owner: (slug: string, actor: string) => Promise<PublishOutcome>;
  /** Whether the publishable record has a dialable phone (#54), for the owner's path. */
  readonly ownerPhone: (slug: string) => Promise<boolean>;
  readonly unpublish: (slug: string, cause: OperatorUnpublishCause, actor: string) => Promise<UnpublishOutcome>;
  /** Closes the slug's open take-down requests; returns how many. */
  readonly closeRequests: (slug: string, resolvedBy: string, at: Date) => Promise<number>;
  readonly now?: () => Date;
}

export const defaultPublishWriteDeps: PublishWriteDeps = {
  subscription: (slug) => loadSubscription(slug),
  outreach: (slug, actor) => publishOutreach(slug, actor),
  owner: (slug, actor) => publishSite(slug, actor),
  ownerPhone: async (slug) => {
    const read = await readPublishable(slug);
    return read.ok && hasDialablePhone(read.site.record.facts.phone);
  },
  unpublish: (slug, cause, actor) => unpublishTenant(slug, cause, actor),
  closeRequests: (slug, resolvedBy, at) => takedownStore().resolveOpenForTenant(slug, { resolution: "taken_offline", resolvedBy, at }),
};

/** The standard ops refusal: a 404, never a 405 or a 401, per ADR-0008. */
export function publishWriteRefusal(): NextResponse {
  return new NextResponse(refusalBody(), {
    status: 404,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store, private",
      "x-robots-tag": "noindex, nofollow",
    },
  });
}

function seeOther(req: NextRequest, path: string): NextResponse {
  const res = NextResponse.redirect(new URL(path, originOf(req)), 303);
  res.headers.set("cache-control", "no-store, private");
  res.headers.set("x-robots-tag", "noindex, nofollow");
  return res;
}

async function readForm(req: NextRequest): Promise<URLSearchParams | null> {
  const type = (req.headers.get("content-type") ?? "").toLowerCase();
  if (!type.startsWith("application/x-www-form-urlencoded")) return null;
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return null;
  let text: string;
  try {
    text = await req.text();
  } catch {
    return null;
  }
  if (text.length > MAX_BODY_BYTES) return null;
  return new URLSearchParams(text);
}

const isAction = (v: string): v is PublishWriteAction => (PUBLISH_WRITE_ACTIONS as readonly string[]).includes(v);
const isCause = (v: string): v is OperatorUnpublishCause => (OPERATOR_UNPUBLISH_CAUSES as readonly string[]).includes(v);

export async function applyPublishWrite(req: NextRequest, gate: ResolvedOpsSession, deps: PublishWriteDeps = defaultPublishWriteDeps): Promise<Response> {
  if (!isSameOrigin(req)) return publishWriteRefusal();
  const cookieValue = req.cookies.get(OPS_SESSION_COOKIE)?.value ?? "";
  const body = await readForm(req);
  if (body === null) return publishWriteRefusal();
  if (!verifyOpsCsrf(cookieValue, body.get("csrf"))) return publishWriteRefusal();

  const action = body.get("action") ?? "";
  const slug = body.get("slug") ?? "";
  if (!isAction(action) || !SLUG.test(slug)) return publishWriteRefusal();
  const base = `/ops/prospects/${slug}`;

  if (action === "take_offline") {
    const cause = body.get("cause") ?? "";
    if (!isCause(cause)) return publishWriteRefusal();
    if (body.get("typedSlug") !== slug) return seeOther(req, `${base}?pub=confirm_mismatch`);
    return takeOffline(req, slug, cause, gate, deps);
  }

  if (body.get("typedSlug") !== slug) return seeOther(req, `${base}?pub=confirm_mismatch`);
  return publish(req, slug, gate, deps);
}

async function publish(req: NextRequest, slug: string, gate: ResolvedOpsSession, deps: PublishWriteDeps): Promise<Response> {
  const base = `/ops/prospects/${slug}`;
  const actor = `operator:${gate.operator.id}`;
  let path: "outreach" | "owner";
  try {
    path = (await deps.subscription(slug)).state === "none" ? "outreach" : "owner";
  } catch {
    return seeOther(req, `${base}?pub=failed`);
  }

  let outcome: OutreachOutcome | PublishOutcome;
  if (path === "outreach") {
    outcome = await deps.outreach(slug, actor);
  } else {
    // #54 on the owner's path too: call-only launch, so no phone, no publish.
    // Checked here so the operator's republish cannot pass a site the owner's
    // own publish will refuse once #78 lands.
    if (!(await deps.ownerPhone(slug).catch(() => false))) return seeOther(req, `${base}?pub=refused_no_phone`);
    outcome = await deps.owner(slug, actor);
  }

  const detail = outcome.ok
    ? { slug, path, outcome: "live", ref: outcome.ref, publishedAt: outcome.publishedAt }
    : { slug, path, outcome: "refused", reason: outcome.reason, rules: outcome.rules };
  const audited = await recordOpsAudit({ operatorId: gate.operator.id, action: PUBLISH_AUDIT.publish, target: slug, detail });
  const result = outcome.ok ? `published_${path}` : `refused_${outcome.reason}`;
  return seeOther(req, withAuditFlag(`${base}?pub=${result}`, audited));
}

async function takeOffline(req: NextRequest, slug: string, cause: OperatorUnpublishCause, gate: ResolvedOpsSession, deps: PublishWriteDeps): Promise<Response> {
  const base = `/ops/prospects/${slug}`;
  const actor = `operator:${gate.operator.id}`;
  const outcome = await deps.unpublish(slug, cause, actor);
  if (outcome === "not_live") return seeOther(req, `${base}?pub=not_live`);
  if (outcome === "failed") return seeOther(req, `${base}?pub=offline_failed`);

  // Every honored take-down closes the slug's open requests; a hold leaves them for ops.
  let requestsClosed: number | "failed" = 0;
  if (cause === "owner_takedown_request") {
    try {
      requestsClosed = await deps.closeRequests(slug, actor, (deps.now ?? (() => new Date()))());
    } catch {
      requestsClosed = "failed";
    }
  }
  const audited = await recordOpsAudit({
    operatorId: gate.operator.id,
    action: PUBLISH_AUDIT.takeOffline,
    target: slug,
    detail: { slug, cause, outcome, requestsClosed },
  });
  const closed = requestsClosed === "failed" ? "&requests=failed" : "";
  return seeOther(req, withAuditFlag(`${base}?pub=offline_${cause}${closed}`, audited));
}
