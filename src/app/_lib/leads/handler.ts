import { createHmac } from "node:crypto";
import { takeSlots, type ThrottleRule, type ThrottleVerdict } from "@/app/_lib/accounts/throttle";
import { alertOnFormRequest } from "@/app/_lib/growth-sms/alerts";
import type { GrowthSmsDeps } from "@/app/_lib/growth-sms/deps";
import { growthSmsDeps } from "@/app/_lib/growth-sms/wiring";
import { refusalBody } from "@/app/_lib/preview-gate";
import { TENANT_SITE_CSP } from "@/app/site/csp";
import { LEAD_HONEYPOT_FIELD, LEAD_TOKEN_FIELD } from "./contract";
import { defaultEligibilityDeps, leadFormState, surfaceOf, type LeadFormState } from "./eligibility";
import { contactInbox } from "@/app/control/_components/launch-flags";
import { formVersionFor, LEAD_NOTICE_EFFECTIVE_DATE, noticeEntityLines, notSentPageHtml, privacyNotice, sentPageHtml } from "./copy";
import { parseLead } from "./fields";
import { after } from "next/server";
import type { LeadStore } from "./store";
import { defaultDeliveryDeps, deliverLead } from "./delivery";
import { defaultTextConsentDeps, LEAD_TEXT_CONSENT_FIELD, LEAD_TEXT_CONSENT_VALUE, recordFormTextConsent, textConsentWords, type TextConsentDeps } from "./text-consent";
import { checkLeadToken } from "./token";
import { inSiteChrome, publishedHome } from "./result-chrome";
import { visitorBusiness } from "@/app/_lib/sites/published-facts";

/**
 * `POST /_lead` on a tenant host (ADR-0028 decision 3), in the ADR's order:
 *
 *   1. 404, before the body is read, unless this tenant's form is live for
 *      this request (`eligibility.ts`). That covers every preview, sample,
 *      unpaid, past_due, canceled, test-mode and unpublished tenant (LF5);
 *   2. same Origin, else 404;
 *   3. urlencoded only, 16 KB cap, else "not sent";
 *   4. the honeypot: filled is a bot;
 *   5. the time trap: missing, forged or under 3 seconds is a bot; over 24
 *      hours is "not sent" (a real visitor with an old tab, told honestly);
 *   6. zod against the pack's fields; a failure is "not sent". It takes a slot
 *      only from the visitor's rejected-send allowance, 10 an hour, never from
 *      the two below (issue #908: a mistyped phone must not use them up);
 *   7. throttles, for a send that passed: 3 an hour per visitor, keyed by an
 *      HMAC of the IP so no IP is stored or reversible (`accounts/throttle.ts`,
 *      insert-if-absent); 3000 a day across the deployment, counted from
 *      `site_leads`; 30 a day per tenant. Over any is "not sent".
 *
 * Steps 6 and 7 are the reverse of ADR-0028's order, on purpose (#908).
 *
 * LL2-H1 (compliance ll2): "sent" renders only after `insert` returns. Every
 * path that stores nothing (honeypot, forged, missing, too fast or expired
 * token, throttled, invalid, a store failure) answers the not-sent page with
 * the phone on record. A phone autofill can beat the 3 second trap and a
 * password manager can fill the honeypot; that person is told to call, never
 * told their request went through.
 *
 * WRITES: one `site_leads` row through the lead store, and the throttle's
 * opaque slot keys. Nothing else: no prospect, interest or suppression store,
 * no outbound mail (LF7, `fence.test.ts`). Then, after the response is sent,
 * `after()` makes the first attempt at `lead_received` to the owner's account
 * address (`delivery.ts`, LF3); a failure there never reaches the visitor, and
 * the 15-minute cron retries it.
 *
 * Issue #68: also after the response, and only for a stored request, the owner
 * text alert is considered (`alertOnFormRequest`). It is skipped while
 * GROWTH_SMS_ALERTS_LIVE is false, and a failure there never reaches the
 * visitor.
 */

/**
 * Room for every field at its `maxLength` in characters the browser encodes as
 * nine bytes each, such as Chinese, Korean or Hindi (issue #941).
 */
export const LEAD_MAX_BODY_BYTES = 16_384;
export const LEAD_VISITOR_LIMIT_PER_HOUR = 3;
/**
 * Issue #908. Sends the field check refuses, counted apart from the 3 above.
 * Nothing is stored or sent for them, so this bounds only the throttle rows a
 * visitor can write: room for typos, no more than 10 an hour.
 */
export const LEAD_REJECTED_LIMIT_PER_HOUR = 10;
export const LEAD_TENANT_LIMIT_PER_DAY = 30;
export const LEAD_DEPLOYMENT_LIMIT_PER_DAY = 3000;
const DAY_S = 24 * 60 * 60;
const HOUR_S = 60 * 60;
/** The visitor throttle's window; the throttle sweep's period rests on it (`throttle-sweep.test.ts`). */
export const LEAD_VISITOR_WINDOW_SECONDS = HOUR_S;

export interface LeadPostDeps {
  state(slug: string): Promise<LeadFormState>;
  now(): Date;
  throttle(rules: readonly ThrottleRule[]): Promise<ThrottleVerdict>;
  /** The business's name and phone on record, for the result pages. */
  business(slug: string): Promise<{ name: string; phone: string | null } | null>;
  /** Kinds and counts only, never a submitted value. */
  log(line: string): void;
  /** The version of the privacy notice this form links (ll3b), or null when it cannot render. */
  noticeVersion(business: { name: string; phone: string | null }, fields: LeadFormStateLive["fields"]): string | null;
  /**
   * The published home page whose chrome the result pages are set in, or null
   * for the plain page. Optional: without it the plain page is served.
   */
  home?(slug: string): Promise<string | null>;
  /** Runs a task after the response is sent (`after()` from next/server in production). */
  schedule(task: () => Promise<void>): void;
  /** The first delivery attempt for a stored request. */
  deliver(slug: string, id: string): Promise<unknown>;
  /** Issue #68. Read after the response. Absent, or with `live` false, no owner alert is considered. */
  ownerAlerts?(): GrowthSmsDeps;
  /** Issue #68. Absent, or with its flags off, a ticked box is ignored. */
  textConsent?(): TextConsentDeps;
}

type LeadFormStateLive = Extract<LeadFormState, { live: true }>;

/** The notice's version for a business, from the production inputs. */
export function defaultNoticeVersion(business: { name: string; phone: string | null }, fields: LeadFormStateLive["fields"]): string | null {
  return (
    privacyNotice({
      business: business.name,
      phone: business.phone,
      fields,
      inbox: contactInbox(),
      effectiveDate: LEAD_NOTICE_EFFECTIVE_DATE,
      entityLines: noticeEntityLines(),
    })?.version ?? null
  );
}

export function defaultLeadPostDeps(req: Request): LeadPostDeps {
  return {
    state: (slug) => leadFormState(slug, defaultEligibilityDeps(surfaceOf(req.headers))),
    now: () => new Date(),
    throttle: (rules) => takeSlots(rules),
    // Issue #520: the name and phone the visitor's page shows, not unconfirmed ones.
    business: (slug) => visitorBusiness(slug),
    log: (line) => console.warn(line),
    home: publishedHome,
    noticeVersion: defaultNoticeVersion,
    schedule: (task) => after(task),
    deliver: (slug, id) => deliverLead(slug, id, defaultDeliveryDeps()),
    ownerAlerts: growthSmsDeps,
    textConsent: defaultTextConsentDeps,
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

export function expectedOrigin(req: Request): string | null {
  const host = req.headers.get("host");
  if (!host) return null;
  const forwarded = req.headers.get("x-forwarded-proto");
  const proto = forwarded === "https" || forwarded === "http" ? forwarded : new URL(req.url).protocol.replace(":", "");
  return `${proto}://${host}`;
}

/** The body, capped, or null when it is not the urlencoded form or is too big. */
async function readForm(req: Request): Promise<URLSearchParams | null> {
  const type = (req.headers.get("content-type") ?? "").toLowerCase();
  if (!type.startsWith("application/x-www-form-urlencoded")) return null;
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > LEAD_MAX_BODY_BYTES) return null;
  if (req.body === null) return null;
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > LEAD_MAX_BODY_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  }
  return new URLSearchParams(new TextDecoder().decode(Buffer.concat(chunks)));
}

export function visitorKey(req: Request, secret: string): string {
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0]?.trim() || req.headers.get("x-real-ip")?.trim() || "unknown";
  return createHmac("sha256", secret).update(`nl-lead-visitor/v1/${ip}`).digest("hex").slice(0, 32);
}

export async function handleLeadPost(req: Request, deps: LeadPostDeps): Promise<Response> {
  const slug = req.headers.get("x-northlight-slug") ?? "";
  if (slug === "") return refuse();
  const state = await deps.state(slug);
  if (!state.live) return refuse();

  const origin = req.headers.get("origin");
  const expected = expectedOrigin(req);
  if (origin === null || expected === null || origin !== expected) return refuse();

  const business = (await safe(() => deps.business(slug))) ?? { name: "this business", phone: null };
  // The result pages in the site's own chrome; the home is read only when a page is built.
  const page = async (plain: string, status: number) => html(inSiteChrome(plain, await safe(async () => (deps.home ? deps.home(slug) : null))), status);
  const notSent = (status: number) => page(notSentPageHtml(business), status);

  const form = await readForm(req);
  if (form === null) return notSent(400);

  const now = deps.now();
  if ((form.get(LEAD_HONEYPOT_FIELD) ?? "") !== "") return bot(deps, "honeypot", notSent);
  const verdict = checkLeadToken(form.get(LEAD_TOKEN_FIELD), slug, state.secret, now);
  if (verdict !== "ok") return bot(deps, verdict, notSent);

  const parsed = parseLead(form, state.fields);
  if (!parsed.ok) {
    const rejected = await deps.throttle([{ key: `lead:rejected:${visitorKey(req, state.secret)}`, limit: LEAD_REJECTED_LIMIT_PER_HOUR, windowSeconds: HOUR_S }]);
    return rejected.ok ? page(notSentPageHtml(business, parsed.reason), 422) : capped(deps, "rejected", notSent);
  }

  const visitor = await deps.throttle([{ key: `lead:visitor:${visitorKey(req, state.secret)}`, limit: LEAD_VISITOR_LIMIT_PER_HOUR, windowSeconds: HOUR_S }]);
  if (!visitor.ok) return capped(deps, "visitor", notSent);
  if (!(await underDeploymentCap(state.store, now))) return capped(deps, "deployment", notSent);
  const tenant = await deps.throttle([{ key: `lead:tenant:${slug}`, limit: LEAD_TENANT_LIMIT_PER_DAY, windowSeconds: DAY_S }]);
  if (!tenant.ok) return capped(deps, "tenant", notSent);

  const noticeVersion = deps.noticeVersion(business, state.fields);
  if (noticeVersion === null) return notSent(503);

  let id: string;
  try {
    id = await state.store.insertReturningId(slug, {
      pack: state.pack,
      formVersion: formVersionFor({ pack: state.pack, fields: state.fields, business: business.name, noticeVersion }),
      ...parsed.lead,
      receivedAt: now,
    });
  } catch (error) {
    deps.log(`[leads] request not stored: ${error instanceof Error ? error.name : "unknown"}`);
    return notSent(503);
  }
  // LF3: the first attempt at the owner's email, after the response.
  deps.schedule(async () => {
    try {
      await deps.deliver(slug, id);
    } catch (error) {
      deps.log(`[leads] lead_received attempt threw: ${error instanceof Error ? error.name : "unknown"}`);
    }
  });
  // Issue #68: only a stored request's ticked box is recorded, after the response.
  const { textConsent } = deps;
  if (textConsent && form.get(LEAD_TEXT_CONSENT_FIELD) === LEAD_TEXT_CONSENT_VALUE) {
    deps.schedule(async () => {
      try {
        const consent = textConsent();
        const words = await textConsentWords(slug, business.name, consent);
        if (words !== null) await recordFormTextConsent(slug, { phone: parsed.lead.phone, words, at: now }, consent);
      } catch (error) {
        deps.log(`[leads] text consent not recorded: ${error instanceof Error ? error.name : "unknown"}`);
      }
    });
  }
  const { ownerAlerts } = deps;
  if (ownerAlerts) {
    deps.schedule(async () => {
      try {
        const alerts = ownerAlerts();
        if (alerts.live) await alertOnFormRequest(slug, { requestId: id }, alerts);
      } catch (error) {
        deps.log(`[leads] owner alert threw: ${error instanceof Error ? error.name : "unknown"}`);
      }
    });
  }
  // LL2-H1: the one place "sent" is built, after the row is stored.
  return page(sentPageHtml(business), 200);
}

export async function underDeploymentCap(store: LeadStore, now: Date): Promise<boolean> {
  try {
    return (await store.countAllSince(new Date(now.getTime() - DAY_S * 1000))) < LEAD_DEPLOYMENT_LIMIT_PER_DAY;
  } catch {
    return false;
  }
}

function bot(deps: LeadPostDeps, kind: string, notSent: (status: number) => Promise<Response>): Promise<Response> {
  deps.log(`[leads] bot check failed (${kind}); nothing stored`);
  return notSent(400);
}

function capped(deps: LeadPostDeps, which: string, notSent: (status: number) => Promise<Response>): Promise<Response> {
  deps.log(`[leads] cap reached (${which}); nothing stored`);
  return notSent(429);
}

async function safe<T>(fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch {
    return null;
  }
}

export type { LeadFormState };
