import { takeSlots, type ThrottleRule, type ThrottleVerdict } from "@/app/_lib/accounts/throttle";
import { refusalBody } from "@/app/_lib/preview-gate";
import { TENANT_SITE_CSP } from "@/app/site/csp";
import { LEAD_HONEYPOT_FIELD, LEAD_TOKEN_FIELD } from "@/app/_lib/leads/contract";
import { notSentPageHtml, sentPageHtml } from "@/app/_lib/leads/copy";
import { defaultDeliveryDeps, deliverLead } from "@/app/_lib/leads/delivery";
import { defaultEligibilityDeps, leadFormState, surfaceOf, type LeadEligibilityDeps, type LeadFormState } from "@/app/_lib/leads/eligibility";
import {
  defaultNoticeVersion,
  expectedOrigin,
  LEAD_REJECTED_LIMIT_PER_HOUR,
  LEAD_TENANT_LIMIT_PER_DAY,
  LEAD_VISITOR_LIMIT_PER_HOUR,
  LEAD_VISITOR_WINDOW_SECONDS,
  underDeploymentCap,
  visitorKey,
} from "@/app/_lib/leads/handler";
import { checkLeadToken } from "@/app/_lib/leads/token";
import { CUSTOM_ORDER_FILE_FIELD, CUSTOM_ORDER_MAX_BODY_BYTES } from "@/lib/schemas/custom-order";
import type { CustomOrderFileStore } from "@/lib/providers/db/custom-order-files";
import { after } from "next/server";
import { checkArtwork, CUSTOM_ORDER_BASE_FIELDS, CUSTOM_ORDER_PACK, customOrderFormVersion, customOrdersOn, parseCustomOrder, refusedBeforeReading } from "./custom-order";
import { appCustomOrderFileStore } from "./custom-order-wiring";
import { visitorBusiness } from "@/app/_lib/sites/published-facts";

/**
 * `POST /_lead/custom-order` on a tenant host (issue #178, ADR-0059). The
 * quote form's contract (`src/app/_lib/leads/handler.ts`, ADR-0028) with a
 * multipart body and artwork files, in the same order:
 *
 *   1. 404, before the body is read, unless custom orders are on (SHOP_ENABLED
 *      and CUSTOM_ORDER_INTAKE_APPROVED), the tenant's quote form would be
 *      live for this request by every one of ADR-0028's conditions (public
 *      surface, paid, published, a sender, the store with delivery and the
 *      owner's list, the notice), its served pack is apparel_print, and the
 *      artwork store is wired;
 *   2. same Origin, else 404;
 *   3. multipart only, 4 MB cap on the whole body, else "not sent";
 *   4. the honeypot and the time trap, as the quote form;
 *   5. the files' count (at most 4) and name lengths, before any is read; then
 *      every file: at most 3 MB, PNG, JPEG or PDF by its bytes, a name that
 *      agrees, and no PDF that runs anything; then the fields.
 *      Any failure is "not sent", nothing is stored, and only the rejected
 *      allowance is charged (#908), the one the quote form charges too;
 *   6. for a valid send only, the quote form's own throttles, by the same
 *      keys, so the two forms share one budget per visitor, per tenant and per
 *      deployment;
 *   7. the request row, then its files in one insert. If the files fail, the
 *      row is deleted again and the answer is "not sent": the owner never gets
 *      a request whose artwork went missing.
 *
 * "Sent" renders only after both are stored (LL2-H1). Then, after the
 * response, the first `lead_received` attempt to the owner's account address,
 * exactly as a quote request (LF3); the 15 minute cron retries it.
 */

export interface CustomOrderPostDeps {
  readonly on: boolean;
  state(slug: string): Promise<LeadFormState>;
  files(): CustomOrderFileStore | null;
  now(): Date;
  throttle(rules: readonly ThrottleRule[]): Promise<ThrottleVerdict>;
  business(slug: string): Promise<{ name: string; phone: string | null } | null>;
  log(line: string): void;
  noticeVersion(business: { name: string; phone: string | null }): string | null;
  schedule(task: () => Promise<void>): void;
  deliver(slug: string, id: string): Promise<unknown>;
}

/** ADR-0028's eligibility, read for the custom order form: the base fields when the served pack is apparel_print, else no form. */
export function customOrderEligibilityDeps(base: LeadEligibilityDeps): LeadEligibilityDeps {
  return { ...base, fieldsFor: (pack) => (pack === CUSTOM_ORDER_PACK ? CUSTOM_ORDER_BASE_FIELDS : null) };
}

export function defaultCustomOrderPostDeps(req: Request): CustomOrderPostDeps {
  return {
    on: customOrdersOn(),
    state: (slug) => leadFormState(slug, customOrderEligibilityDeps(defaultEligibilityDeps(surfaceOf(req.headers)))),
    files: () => appCustomOrderFileStore(),
    now: () => new Date(),
    throttle: (rules) => takeSlots(rules),
    // Issue #520: the name and phone the visitor's page shows, not unconfirmed ones.
    business: (slug) => visitorBusiness(slug),
    log: (line) => console.warn(line),
    noticeVersion: (business) => defaultNoticeVersion(business, CUSTOM_ORDER_BASE_FIELDS),
    schedule: (task) => after(task),
    deliver: (slug, id) => deliverLead(slug, id, defaultDeliveryDeps()),
  };
}

const HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store, private",
  "x-robots-tag": "noindex, nofollow",
  "content-security-policy": TENANT_SITE_CSP,
  "x-content-type-options": "nosniff",
} as const;

const html = (body: string, status: number) => new Response(body, { status, headers: HEADERS });
const refuse = () => html(refusalBody(), 404);

/** The body, capped, as FormData, or null when it is not multipart, too big, or does not parse. */
async function readMultipart(req: Request): Promise<FormData | null> {
  const type = req.headers.get("content-type") ?? "";
  if (!type.toLowerCase().startsWith("multipart/form-data")) return null;
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > CUSTOM_ORDER_MAX_BODY_BYTES) return null;
  if (req.body === null) return null;
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > CUSTOM_ORDER_MAX_BODY_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    return await new Response(Buffer.concat(chunks), { headers: { "content-type": type } }).formData();
  } catch {
    return null;
  }
}

export async function handleCustomOrderPost(req: Request, deps: CustomOrderPostDeps): Promise<Response> {
  const slug = req.headers.get("x-northlight-slug") ?? "";
  if (slug === "" || !deps.on) return refuse();
  const files = deps.files();
  if (files === null) return refuse();
  const state = await deps.state(slug);
  if (!state.live || state.pack !== CUSTOM_ORDER_PACK) return refuse();

  const origin = req.headers.get("origin");
  const expected = expectedOrigin(req);
  if (origin === null || expected === null || origin !== expected) return refuse();

  const business = (await safe(() => deps.business(slug))) ?? { name: "this business", phone: null };
  const notSent = (status: number) => html(notSentPageHtml(business), status);

  const form = await readMultipart(req);
  if (form === null) return notSent(413);

  const now = deps.now();
  const honeypot = form.get(LEAD_HONEYPOT_FIELD);
  if (honeypot !== null && honeypot !== "") return bot(deps, "honeypot", notSent);
  const token = form.get(LEAD_TOKEN_FIELD);
  const verdict = checkLeadToken(typeof token === "string" ? token : null, slug, state.secret, now);
  if (verdict !== "ok") return bot(deps, verdict, notSent);

  const entries = form.getAll(CUSTOM_ORDER_FILE_FIELD);
  const early = refusedBeforeReading(entries);
  const artwork =
    early !== null
      ? { ok: false as const, reason: early }
      : checkArtwork(entries, await Promise.all(entries.map(async (e) => (typeof e === "string" ? new Uint8Array() : new Uint8Array(await e.arrayBuffer())))));
  // Issue #908: a refused send takes a slot from the rejected allowance the two forms share, never from the limits below.
  const rejected = async (line?: string) => {
    const slot = await deps.throttle([{ key: `lead:rejected:${visitorKey(req, state.secret)}`, limit: LEAD_REJECTED_LIMIT_PER_HOUR, windowSeconds: 60 * 60 }]);
    if (!slot.ok) return capped(deps, "rejected", notSent);
    if (line !== undefined) deps.log(line);
    return notSent(422);
  };
  if (!artwork.ok) return rejected(`[custom-order] files refused (${artwork.reason}); nothing stored`);
  const parsed = parseCustomOrder(form, artwork.files.length, now);
  if (!parsed.ok) return rejected();

  const visitor = await deps.throttle([{ key: `lead:visitor:${visitorKey(req, state.secret)}`, limit: LEAD_VISITOR_LIMIT_PER_HOUR, windowSeconds: LEAD_VISITOR_WINDOW_SECONDS }]);
  if (!visitor.ok) return capped(deps, "visitor", notSent);
  if (!(await underDeploymentCap(state.store, now))) return capped(deps, "deployment", notSent);
  const tenant = await deps.throttle([{ key: `lead:tenant:${slug}`, limit: LEAD_TENANT_LIMIT_PER_DAY, windowSeconds: 24 * 60 * 60 }]);
  if (!tenant.ok) return capped(deps, "tenant", notSent);

  const noticeVersion = deps.noticeVersion(business);
  if (noticeVersion === null) return notSent(503);

  let id: string;
  try {
    id = await state.store.insertReturningId(slug, {
      pack: CUSTOM_ORDER_PACK,
      formVersion: customOrderFormVersion(business.name, noticeVersion),
      ...parsed.order,
      receivedAt: now,
    });
  } catch (error) {
    deps.log(`[custom-order] request not stored: ${error instanceof Error ? error.name : "unknown"}`);
    return notSent(503);
  }
  if (artwork.files.length > 0) {
    try {
      await files.insertFiles(slug, id, artwork.files);
    } catch (error) {
      deps.log(`[custom-order] files not stored: ${error instanceof Error ? error.name : "unknown"}; request withdrawn`);
      await safe(() => state.store.deleteForTenant(slug, id));
      return notSent(503);
    }
  }
  deps.schedule(async () => {
    try {
      await deps.deliver(slug, id);
    } catch (error) {
      deps.log(`[custom-order] lead_received attempt threw: ${error instanceof Error ? error.name : "unknown"}`);
    }
  });
  return html(sentPageHtml(business), 200);
}

function bot(deps: CustomOrderPostDeps, kind: string, notSent: (status: number) => Response): Response {
  deps.log(`[custom-order] bot check failed (${kind}); nothing stored`);
  return notSent(400);
}

function capped(deps: CustomOrderPostDeps, which: string, notSent: (status: number) => Response): Response {
  deps.log(`[custom-order] cap reached (${which}); nothing stored`);
  return notSent(429);
}

async function safe<T>(fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch {
    return null;
  }
}
