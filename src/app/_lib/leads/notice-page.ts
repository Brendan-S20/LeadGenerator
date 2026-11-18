import { refusalBody } from "@/app/_lib/preview-gate";
import { loadProspect } from "@/app/_lib/sites/store";
import { TENANT_SITE_CSP } from "@/app/site/csp";
import { contactInbox } from "@/app/control/_components/launch-flags";
import { LEAD_NOTICE_EFFECTIVE_DATE, noticeEntityLines, privacyNotice, type BusinessOnRecord } from "./copy";
import { inSiteChrome, publishedHome } from "./result-chrome";
import { defaultEligibilityDeps, leadFormState, type LeadFormState, type LeadSurface } from "./eligibility";

/**
 * The tenant-site privacy notice page at `/_lead/privacy` (LF1; ll3b "served
 * noindex at a fixed path on the tenant host, and linked from the consent line
 * and the footer of every page with a live form"). A fixed template from the
 * record (`privacyNotice`), no model. It answers 200 only while this tenant's
 * form is live for this request and the notice renders with no placeholder;
 * every other case is the plain 404, so it is never served on a preview, a
 * sample or any tenant whose form is inert.
 */

export interface NoticePageDeps {
  state(slug: string): Promise<LeadFormState>;
  business(slug: string): Promise<BusinessOnRecord | null>;
  inbox(): string | null;
  readonly effectiveDate: string | null;
  entityLines(): readonly string[];
  /** The published home page to set the notice in, or null for the plain page (`result-chrome.ts`). */
  home?(slug: string): Promise<string | null>;
}

export function defaultNoticePageDeps(surface: LeadSurface): NoticePageDeps {
  return {
    state: (slug) => leadFormState(slug, defaultEligibilityDeps(surface)),
    business: async (slug) => {
      const record = await loadProspect(slug);
      return record ? { name: record.facts.displayName, phone: record.facts.phone ?? null } : null;
    },
    inbox: () => contactInbox(),
    effectiveDate: LEAD_NOTICE_EFFECTIVE_DATE,
    entityLines: () => noticeEntityLines(),
    home: publishedHome,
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

export async function noticeResponse(slug: string, deps: NoticePageDeps): Promise<Response> {
  if (slug === "") return refuse();
  const state = await deps.state(slug);
  if (!state.live) return refuse();
  const business = await deps.business(slug);
  if (business === null) return refuse();
  const notice = privacyNotice({
    business: business.name,
    phone: business.phone,
    fields: state.fields,
    inbox: deps.inbox(),
    effectiveDate: deps.effectiveDate,
    entityLines: deps.entityLines(),
  });
  if (notice === null) return refuse();
  let home: string | null = null;
  try {
    home = deps.home ? await deps.home(slug) : null;
  } catch {
    home = null;
  }
  return new Response(inSiteChrome(notice.html, home), { status: 200, headers: HEADERS });
}
