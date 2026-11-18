import { selectDataBackend, storeDb } from "@/app/_lib/data-backend";
import { loadSubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import { loadProspect, readServedSite } from "@/app/_lib/sites/store";
import { isSampleSlug } from "@/lib/pipeline/fixture-samples";
import type { PackId } from "@/lib/industry/packs";
import type { TenantStatus } from "@/lib/providers/db/types";
import type { PracticeArea } from "@/lib/schemas/site";
import { transactionalSenderStatusOf } from "@/lib/providers/email/sender-status";
import { contactInbox } from "@/app/control/_components/launch-flags";
import { leadFormConfig, type LeadEnv } from "./config";
import { LEAD_COPY, LEAD_NOTICE_EFFECTIVE_DATE } from "./copy";
import { SURFACE_HEADER, type LeadFieldKey } from "./contract";
import { leadFieldsFor } from "./fields";
import { hasDeliveryMethods, hasOwnerMethods, leadStore, type LeadDeliveryStore, type LeadOwnerStore, type LeadStore } from "./store";

/**
 * Whether a tenant's form is live for THIS request (ADR-0028 decision 2, LF5).
 * Decided per request, so stored bytes stay immutable and a cancel turns the
 * form off on the next request with no regenerate. Live only when ALL hold,
 * checked cheapest first, so with the switch off or on a preview nothing at
 * all is read:
 *
 *   1. the switch: the code constant LEAD_CAPTURE_LIVE (LL2-S1), then
 *      LEAD_FORM_ENABLED and LEAD_FORM_SECRET (`config.ts`);
 *   2. the surface is `public` (a preview never collects, INV-10). The
 *      middleware marks a request `public` only on a published tenant's
 *      branch; share-token previews and samples stay `preview`;
 *   3. the tenant is not a sample (SG6);
 *   4. a live transactional sender is configured (SMTP complete): storage is
 *      not delivery, so no live form without email;
 *   5. a lead store exists (`Db.siteLeads`) with delivery (`no_store`) and the
 *      owner's request list (`no_owner_list`: the email's list line and P9
 *      and P12 rest on it), and the privacy notice can
 *      render (a proven PV1 inbox and an effective date; the consent line
 *      links it, ll3b);
 *   6. an active, live-mode subscription with `published_at` set;
 *   7. the tenant row is `live` with `published_at` set;
 *   8. the served site's pack has a form for this record (`fields.ts`, read
 *      through `leadFormFor`): medical_dental never does, and
 *      professional_b2b does only for a practice area outside law, insurance
 *      and financial advice, never for an absent one (LF4).
 *
 * Any read that throws is `error`: inert, never live.
 */

export type LeadSurface = "preview" | "public";

export type LeadInertReason =
  | "disabled"
  | "preview"
  | "sample"
  | "no_sender"
  | "no_store"
  | "no_owner_list"
  | "no_notice"
  | "not_paid"
  | "test_mode"
  | "unpublished"
  | "not_live"
  | "no_form"
  | "error";

export type LeadFormState =
  | {
      readonly live: true;
      readonly slug: string;
      readonly pack: PackId;
      readonly fields: readonly LeadFieldKey[];
      readonly secret: string;
      readonly store: LeadStore & LeadDeliveryStore & LeadOwnerStore;
    }
  | { readonly live: false; readonly reason: LeadInertReason };

export interface LeadEligibilityDeps {
  readonly env: LeadEnv;
  /** LL2-S1: the code constant. Omitted, `LEAD_CAPTURE_LIVE` itself; only a test passes true. */
  readonly captureLive?: boolean;
  /** Whether the tenant privacy notice can render (PV1 inbox proven, effective date set). Omitted, the production answer. */
  readonly noticeReady?: () => boolean;
  readonly surface: LeadSurface;
  subscription(slug: string): Promise<SubscriptionRecord>;
  tenant(slug: string): Promise<{ status: TenantStatus; publishedAt: string | null } | null>;
  servedPack(slug: string): Promise<PackId | null>;
  /** The record's confirmed practice area (routing only, never stated), or undefined. */
  practiceArea(slug: string): Promise<PracticeArea | undefined>;
  fieldsFor(pack: PackId | null, practiceArea: PracticeArea | undefined): readonly LeadFieldKey[] | null;
  store(): LeadStore | null;
}

/** The production answer: the notice needs the proven contact inbox (PV1) and its effective date (P17). */
export function noticeReadyNow(): boolean {
  return contactInbox() !== null && LEAD_NOTICE_EFFECTIVE_DATE !== null;
}

/** The surface a request arrived on: `public` only when the middleware said exactly that. */
export function surfaceOf(headers: Headers): LeadSurface {
  return headers.get(SURFACE_HEADER) === "public" ? "public" : "preview";
}

const inert = (reason: LeadInertReason): LeadFormState => ({ live: false, reason });

/** Whether the quote form notice's processor line (P10) is true for this sender. Exported for its test. */
export function p10MatchesSender(sender: "smtp" | "resend", p10: string = LEAD_COPY.NOTICE_P10): boolean {
  return sender === "smtp" ? p10.includes("Google Workspace sends the email") : !p10.includes("Google Workspace sends") && p10.includes("Resend");
}

export async function leadFormState(slug: string, deps: LeadEligibilityDeps): Promise<LeadFormState> {
  const config = deps.captureLive === undefined ? leadFormConfig(deps.env) : leadFormConfig(deps.env, deps.captureLive);
  if (!config.enabled) return inert("disabled");
  if (deps.surface !== "public") return inert("preview");
  if (isSampleSlug(slug)) return inert("sample");
  // A live sender, SMTP or Resend, whichever the switch selects (issue #83); never the dev outbox.
  const sender = transactionalSenderStatusOf(deps.env).kind;
  if (sender !== "smtp" && sender !== "resend") return inert("no_sender");
  // The quote form's notice names the processor that emails the request (P10,
  // PV4). While it still says Google Workspace sends the email, a Resend
  // sender would make that sentence false, so the form fails closed until P10
  // is re-worded and approved for the flip (compliance review of PR #204).
  if (sender === "resend" && !p10MatchesSender(sender)) return inert("no_sender");
  try {
    const store = deps.store();
    // No delivery, no live form: storage is not delivery (ADR-0028 decision 2).
    if (store === null || !hasDeliveryMethods(store)) return inert("no_store");
    // The owner's request list (INV-27): the lead_received email tells the
    // owner "See your requests in your account:", and the tenant notice (P9,
    // P12) rests on it too, so no live form without it.
    if (!hasOwnerMethods(store)) return inert("no_owner_list");
    if (!(deps.noticeReady ?? noticeReadyNow)()) return inert("no_notice");

    const sub = await deps.subscription(slug);
    if (sub.state !== "active") return inert("not_paid");
    if (sub.live !== true) return inert("test_mode");
    if (sub.publishedAt === null) return inert("unpublished");

    const tenant = await deps.tenant(slug);
    if (tenant === null || tenant.status !== "live" || tenant.publishedAt === null) return inert("not_live");

    const pack = await deps.servedPack(slug);
    const fields = deps.fieldsFor(pack, pack === null ? undefined : await deps.practiceArea(slug));
    if (pack === null || fields === null) return inert("no_form");

    return { live: true, slug, pack, fields, secret: config.secret, store };
  } catch {
    return inert("error");
  }
}

/** The production reads. The tenant row exists only in postgres; files mode has none, so it is never live. */
export function defaultEligibilityDeps(surface: LeadSurface, env: LeadEnv = process.env): LeadEligibilityDeps {
  return {
    env,
    surface,
    subscription: (slug) => loadSubscription(slug),
    tenant: async (slug) => {
      if (selectDataBackend() !== "postgres") return null;
      const row = await storeDb().tenants.getBySlug(slug);
      return row === null ? null : { status: row.status, publishedAt: row.publishedAt };
    },
    servedPack: async (slug) => (await readServedSite(slug))?.inputs?.plan.pack ?? null,
    practiceArea: async (slug) => (await loadProspect(slug))?.facts.practiceArea,
    fieldsFor: (pack, practiceArea) => leadFieldsFor(pack, practiceArea === undefined ? {} : { practiceArea }),
    store: () => leadStore(),
  };
}
