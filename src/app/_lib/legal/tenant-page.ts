import { loadProspect } from "@/app/_lib/sites/store";
import { privacyNoticeBlocks, type BusinessOnRecord, type NoticeBlock } from "@/app/_lib/leads/copy";
import { defaultNoticePageDeps, type NoticePageDeps } from "@/app/_lib/leads/notice-page";
import type { LeadSurface } from "@/app/_lib/leads/eligibility";
import { textingProgramOn } from "@/lib/compliance/texting";
import { tenantLegalHtml, tenantLegalPage, type TenantLegalKind } from "./tenant";

/**
 * Issue #74: a client site's `/privacy` or `/terms`, from the record and the
 * home page as it serves. The route decides who may see it (the preview gate
 * upstream, or the published branch); this only builds it.
 */

export interface TenantLegalDeps {
  business(slug: string): Promise<BusinessOnRecord | null>;
  /** The quote form's notice deps; the form section renders only while the form is live and its notice renders. */
  readonly notice: NoticePageDeps;
  texting(slug: string): boolean;
}

export function defaultTenantLegalDeps(surface: LeadSurface): TenantLegalDeps {
  return {
    business: async (slug) => {
      const record = await loadProspect(slug);
      return record ? { name: record.facts.displayName, phone: record.facts.phone ?? null } : null;
    },
    notice: defaultNoticePageDeps(surface),
    texting: (slug) => textingProgramOn(slug),
  };
}

async function formNoticeFor(slug: string, business: BusinessOnRecord, deps: NoticePageDeps): Promise<readonly NoticeBlock[] | null> {
  const state = await deps.state(slug);
  if (!state.live) return null;
  return privacyNoticeBlocks({
    business: business.name,
    phone: business.phone,
    fields: state.fields,
    inbox: deps.inbox(),
    effectiveDate: deps.effectiveDate,
    entityLines: deps.entityLines(),
  });
}

/** The page's HTML, or null (no record, `/terms` with texting off, or a home page without the renderer's shape). */
export async function tenantLegalDocument(
  kind: TenantLegalKind,
  path: string,
  input: { readonly slug: string; readonly home: string; readonly site: string },
  deps: TenantLegalDeps,
): Promise<string | null> {
  const business = await deps.business(input.slug);
  if (business === null) return null;
  const formNotice = kind === "privacy" ? await formNoticeFor(input.slug, business, deps.notice) : null;
  const page = tenantLegalPage(kind, {
    business: business.name,
    phone: business.phone,
    site: input.site,
    entityLines: deps.notice.entityLines(),
    formNotice,
    texting: deps.texting(input.slug),
  });
  return page === null ? null : tenantLegalHtml(input.home, page, path);
}
