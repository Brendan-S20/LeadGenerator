/**
 * Issue #276. Funnel events for the product's own pages (customerready.app), counted with
 * Vercel Web Analytics custom events: no cookies, aggregate counts, nothing
 * that identifies a person (docs/legal/privacy.md, "Vercel Web Analytics").
 * Tenant sites never load it: they are route handlers served with
 * `script-src 'none'` (`src/app/site/csp.ts`).
 *
 * Names are fixed so the funnel reads the same over time. Pageviews on `/` and
 * `/start` come from the `<Analytics />` script itself. `preview_sent` is server
 * only: the operator emails an owner their preview link (not a buyer step).
 *
 * Pure module: shared by the client marker and the server actions, so it
 * imports nothing from either side.
 */
export const FUNNEL_EVENTS = [
  "start_view",
  "intake_submitted",
  "fact_confirm_view",
  "fact_confirmed",
  "checkout_started",
  "checkout_completed",
  "preview_sent",
] as const;

export type FunnelEvent = (typeof FUNNEL_EVENTS)[number];

/**
 * First-landing attribution, at most two properties (Vercel Pro's per-event
 * limit). `source` is `utm_source/utm_medium`, else the referring host, else
 * `(direct)`. `campaign` is `utm_campaign`, else `(none)`.
 */
export type Attribution = { readonly campaign: string; readonly source: string };

export const NO_ATTRIBUTION: Attribution = Object.freeze({ campaign: "(none)", source: "(direct)" });

/** Form fields the /start wrapper adds so the server can attribute a stored request. */
export const ATTR_CAMPAIGN_FIELD = "_cr_campaign";
export const ATTR_SOURCE_FIELD = "_cr_source";
export const INTERNAL_FIELD = "_cr_internal";

/**
 * Issue #305: the request header the middleware sets on a POST to
 * `/start?internal=1`, so the server marks an internal test from the address
 * itself, with JavaScript off too. Any client-sent copy is dropped first.
 */
export const START_INTERNAL_HEADER = "x-cr-start-internal";

/** Browser storage keys. Attribution is tab-scoped (sessionStorage); the internal mark is per browser (localStorage). */
export const ATTR_STORAGE_KEY = "cr_attr";
export const INTERNAL_STORAGE_KEY = "cr_internal";

/**
 * Keeps a tag value to a short slug. Anything that could carry a person's
 * details (an `@`, a run of digits long enough to be a phone number) is
 * dropped, so a mistyped campaign link cannot put PII into analytics.
 */
export function cleanTag(raw: string | null | undefined, fallback: string): string {
  if (!raw) return fallback;
  const value = raw.trim().toLowerCase();
  // An email, or ten or more digits once phone punctuation is removed.
  if (value.includes("@") || /\d{10,}/.test(value.replace(/[\s().+_-]/g, ""))) return "(redacted)";
  const slug = value.replace(/[^a-z0-9._/-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64);
  return slug || fallback;
}

/** Attribution from a landing URL's query and `document.referrer`; a referrer on `ownHost` counts as direct. */
export function attributionFrom(search: string, referrer: string, ownHost: string): Attribution {
  const q = new URLSearchParams(search);
  const utmSource = q.get("utm_source");
  const utmMedium = q.get("utm_medium");
  let source: string = NO_ATTRIBUTION.source;
  if (utmSource) {
    source = cleanTag(utmMedium ? `${utmSource}/${utmMedium}` : utmSource, NO_ATTRIBUTION.source);
  } else if (referrer) {
    try {
      const host = new URL(referrer).hostname.replace(/^www\./, "");
      if (host && host !== ownHost.replace(/^www\./, "")) source = cleanTag(host, NO_ATTRIBUTION.source);
    } catch {
      // An unreadable referrer is direct.
    }
  }
  return { campaign: cleanTag(q.get("utm_campaign"), NO_ATTRIBUTION.campaign), source };
}

/** Reads attribution posted back by the /start wrapper, cleaned again (a POST body is untrusted). */
export function attributionFromForm(form: FormData): Attribution {
  const campaign = form.get(ATTR_CAMPAIGN_FIELD);
  const source = form.get(ATTR_SOURCE_FIELD);
  return {
    campaign: cleanTag(typeof campaign === "string" ? campaign : null, NO_ATTRIBUTION.campaign),
    source: cleanTag(typeof source === "string" ? source : null, NO_ATTRIBUTION.source),
  };
}
