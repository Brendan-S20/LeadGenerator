import { refusalBody } from "@/app/_lib/preview-gate";
import { loadProspect } from "@/app/_lib/sites/store";
import { publishStore } from "@/app/_lib/publish/store";
import { customDomainStillServes } from "@/app/_lib/domains/serving";
import { noticeEntityLines, type BusinessOnRecord } from "@/app/_lib/leads/copy";
import { defaultEligibilityDeps, leadFormState, surfaceOf } from "@/app/_lib/leads/eligibility";
import { TENANT_SITE_CSP } from "@/app/site/csp";
import { isSmsSender } from "@/app/control/_components/launch-flags";
import { LEGAL_LINKS_HTML, LEGAL_LINKS_WITH_TERMS_HTML } from "@/lib/render/html";
import { INDEXABLE_HEADER } from "@/middleware";
import type { LeadFieldKey } from "@/lib/schemas/lead";
import { clientPrivacyPage, clientTermsPage } from "./client-pages";

/**
 * `GET /privacy` and `GET /terms` on a tenant host (issue #74 item 6). The
 * middleware rewrites them to `/site/privacy` and `/site/terms` exactly as it
 * rewrites every other tenant page: behind the share token on a preview host,
 * with no token on a published host (ADR-0034), where Twilio's reviewer has to
 * open them. On a published host the tenant's own publish state and domain
 * row are checked again, as the page route does. Always noindex and no-store:
 * the pages are there to be read from the opt-in, not ranked.
 */

export type ClientLegalWhich = "privacy" | "terms";

export interface ClientLegalDeps {
  business(slug: string): Promise<BusinessOnRecord | null>;
  /** Whether a published host may still serve this tenant (status live, domain row still this host's). */
  stillPublished(slug: string, host: string | null): Promise<boolean>;
  /** The form's fields while it is live for this request, else null. */
  formFields(slug: string): Promise<readonly LeadFieldKey[] | null>;
  entityLines(): readonly string[];
  /** Whether this tenant is a registered texting sender (`isSmsSender`). */
  smsSender(slug: string): boolean;
}

/**
 * The footer's legal paragraph for this tenant: a registered sender's page
 * also links /terms. Applied per response by the site route, because a
 * stored page is rendered once for every tenant alike.
 */
export function withTextTermsLink(html: string, slug: string, sender: (slug: string) => boolean = isSmsSender): string {
  return sender(slug) ? html.replace(LEGAL_LINKS_HTML, LEGAL_LINKS_WITH_TERMS_HTML) : html;
}

export function defaultClientLegalDeps(headers: Headers): ClientLegalDeps {
  return {
    business: async (slug) => {
      const record = await loadProspect(slug);
      return record ? { name: record.facts.displayName, phone: record.facts.phone ?? null } : null;
    },
    stillPublished: async (slug, host) => {
      if ((await publishStore().state(slug)).status !== "live") return false;
      return (await customDomainStillServes(slug, host)) === "serve";
    },
    formFields: async (slug) => {
      const state = await leadFormState(slug, defaultEligibilityDeps(surfaceOf(headers)));
      return state.live ? state.fields : null;
    },
    entityLines: () => noticeEntityLines(),
    smsSender: (slug) => isSmsSender(slug),
  };
}

const HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store, private",
  "x-robots-tag": "noindex, nofollow",
  "content-security-policy": TENANT_SITE_CSP,
  "x-content-type-options": "nosniff",
} as const;

const refuse = () => new Response(refusalBody(), { status: 404, headers: HEADERS });

/** A host the middleware already resolved, or null when it is not a plain host name. */
function siteOrigin(host: string | null): string | null {
  if (host === null) return null;
  const h = host.toLowerCase();
  return /^[a-z0-9.-]+(?::\d+)?$/.test(h) ? `https://${h}` : null;
}

export async function clientLegalResponse(which: ClientLegalWhich, headers: Headers, deps: ClientLegalDeps = defaultClientLegalDeps(headers)): Promise<Response> {
  const slug = headers.get("x-northlight-slug") ?? "";
  if (slug === "") return refuse();
  const host = headers.get("x-northlight-host") ?? headers.get("host");
  const origin = siteOrigin(host);
  if (origin === null) return refuse();
  try {
    if (headers.get(INDEXABLE_HEADER) === "1" && !(await deps.stillPublished(slug, host))) return refuse();
    const business = await deps.business(slug);
    if (business === null) return refuse();
    const input = {
      business: business.name,
      phone: business.phone,
      siteOrigin: origin,
      formFields: which === "privacy" ? await deps.formFields(slug) : null,
      entityLines: deps.entityLines(),
      smsSender: deps.smsSender(slug),
    };
    const page = which === "privacy" ? clientPrivacyPage(input) : clientTermsPage(input);
    if (page === null) return refuse();
    return new Response(page.html, { status: 200, headers: HEADERS });
  } catch {
    return refuse();
  }
}
