import { NextResponse, type NextRequest } from "next/server";
import { refusalBody } from "@/app/_lib/preview-gate";
import { attestationStoreFor, CORRECTION_RESOLUTIONS, type AttestationStore, type CorrectionResolution } from "@/app/_lib/sites/attestations";
import { loadSubscription } from "@/app/_lib/billing/store";
import type { SubscriptionState } from "@/app/_lib/billing/state";
import { verifiedSourceOf } from "@/app/_lib/sites/practice-area-sources";
import { loadProspect, saveProspect } from "@/app/_lib/sites/store";
import { changeRequestStore } from "@/app/_lib/change-requests/store";
import { FACT_EDIT_FIELDS } from "@/lib/providers/db/fact-edits";
import type { ResolvedOpsSession } from "./accounts-db";
import { isSameOrigin, verifyOpsCsrf } from "./csrf";
import { isPaidState } from "@/app/_lib/sites/facts-confirmed";
import { applyFactEdit, paidTenantHeld, stageOf, type FactEditDeps } from "./fact-edit";
import { factEditStore } from "./fact-edit-store";
import { structuredFields } from "./fact-structured";
import { OPS_SESSION_COOKIE } from "./gate";
import { originOf } from "./session-cookie";
import { recordOpsAudit, withAuditFlag } from "./write-audit";

/**
 * `POST /ops/facts/act`, the fact edit console write (issue #99, ADR-0039,
 * INV-28 clause 5 allowlist). Reached only from
 * `src/app/control/ops/facts/act/route.ts`, whose first statement is
 * `requireWriteOperator()`; a read-only session is refused there with a 404
 * and mutates nothing (mutation-proven in that route's test).
 *
 * Two verbs:
 *
 *   edit                the fact edit (`./fact-edit.ts`). It changes what the
 *                       next build states and, after a claim, voids the
 *                       owner's confirmation, so it takes the TYPED-SLUG
 *                       confirm: a mismatch writes nothing.
 *   resolve_correction  closes an owner's report in the browser, the
 *                       documented replacement for `npm run facts:corrections
 *                       -- resolve` (the CLI stays as a fallback). The same
 *                       two closed outcomes, the operator's own name, and a
 *                       named source on a report naming the practice area
 *                       (ruling kk27 item 2). It never confirms anything for
 *                       the owner. A PLAIN confirm.
 *
 * CSRF (origin plus the per-session token) on every write. One `ops_audit`
 * row per completed write: the slug, the field names and ids, never a value.
 */

const SLUG = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** 21 fields at up to 40 lines of 300 characters, URL-encoded, fits well inside this. */
const MAX_BODY_BYTES = 256 * 1024;

export const FACT_EDIT_AUDIT = "facts.edit";
export const FACT_RESOLVE_AUDIT = "facts.resolve_correction";

export function factEditRefusal(): NextResponse {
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

export interface FactWriteDeps extends Omit<FactEditDeps, "now"> {
  /** The tenant's subscription state: `none` is before a claim; a paid state follows INV-9 Option 1 (ADR-0041). */
  readonly subscriptionState: (slug: string) => Promise<SubscriptionState>;
  /** Defaults to `FACT_EDIT_DRAFTS_ENABLED`; false brings back the 2026-10-28 hold. */
  readonly draftsEnabled?: boolean;
  readonly now?: () => Date;
}

export function defaultFactWriteDeps(): FactWriteDeps {
  return {
    load: (slug) => loadProspect(slug),
    save: (record) => saveProspect(record),
    ledger: factEditStore(),
    attestations: attestationStoreFor(),
    changeRequests: (slug) => changeRequestStore().listForTenant(slug),
    subscriptionState: async (slug) => (await loadSubscription(slug)).state,
  };
}

function optionalId(value: string | null): string | null | false {
  if (value === null || value === "") return null;
  return UUID.test(value) ? value : false;
}

export async function applyFactWrite(
  req: NextRequest,
  gate: ResolvedOpsSession,
  resolveDeps: () => FactWriteDeps = defaultFactWriteDeps,
): Promise<Response> {
  if (!isSameOrigin(req)) return factEditRefusal();
  const cookieValue = req.cookies.get(OPS_SESSION_COOKIE)?.value ?? "";
  const body = await readForm(req);
  if (body === null) return factEditRefusal();
  if (!verifyOpsCsrf(cookieValue, body.get("csrf"))) return factEditRefusal();

  const action = body.get("action") ?? "";
  const slug = body.get("slug") ?? "";
  if ((action !== "edit" && action !== "resolve_correction") || !SLUG.test(slug)) return factEditRefusal();
  const base = `/ops/prospects/${slug}`;
  const back = (query: string, audited = true) => seeOther(req, `${withAuditFlag(`${base}?${query}`, audited)}#facts`);

  if (action === "edit") {
    // The typed-slug confirm: a mismatch writes nothing and says so.
    if (body.get("typedSlug") !== slug) return back("facts=confirm_mismatch");
    const correctionId = optionalId(body.get("correctionId"));
    const changeRequestId = optionalId(body.get("changeRequestId"));
    if (correctionId === false || changeRequestId === false) return factEditRefusal();
    const submitted: Record<string, string> = {};
    for (const field of FACT_EDIT_FIELDS) {
      const value = body.get(`f_${field}`);
      if (value !== null) submitted[field] = value;
    }

    let deps: FactWriteDeps;
    let state: SubscriptionState;
    try {
      deps = resolveDeps();
      state = await deps.subscriptionState(slug);
    } catch {
      return back("facts=unavailable");
    }
    // INV-9 Option 1 (2026-10-29, ADR-0041): a paid tenant's edit goes ahead
    // and the live site keeps the last confirmed build; the regenerate then
    // writes an unpublished draft for the owner to confirm. With the draft
    // path off, the 2026-10-28 hold refuses before any ledger row or fact write.
    if (paidTenantHeld(state, deps.draftsEnabled)) return back("facts=paid_tenant_held");
    // Issue #170: the structured inputs (hours by day, service areas, services,
    // licenses) become the same field text, after their format and duplicate
    // checks. A problem writes nothing and names itself.
    if (body.get("s_fields")) {
      const record = await deps.load(slug).catch(() => null);
      if (!record) return back("facts=no_record");
      const structured = structuredFields(body, record.facts);
      if (!structured.ok) return back(`facts=${structured.error}`);
      Object.assign(submitted, structured.submitted);
    }
    const stage = stageOf(state !== "none");
    const outcome = await applyFactEdit(
      {
        slug,
        stage,
        factsVersion: body.get("factsVersion") ?? "",
        submitted,
        source: body.get("source") ?? "",
        correctionId,
        changeRequestId,
        operator: { id: gate.operator.id, displayName: gate.operator.displayName },
      },
      { ...deps, now: deps.now ?? (() => new Date()) },
    ).catch(() => ({ ok: false as const, reason: "ledger_failed" as const }));

    if (!outcome.ok) {
      if (outcome.reason !== "facts_unsaved" || !outcome.edit) return back(`facts=${outcome.reason}`);
      // The ledger row landed and the facts did not: audited, so the record of the attempt is not only the ledger.
      const audited = await recordOpsAudit({
        operatorId: gate.operator.id,
        action: FACT_EDIT_AUDIT,
        target: slug,
        detail: { editId: outcome.edit.id, fields: outcome.edit.fields, stage, source: outcome.edit.source, applied: false },
      });
      return back(`facts=facts_unsaved&edit=${outcome.edit.id}`, audited);
    }

    const { edit } = outcome;
    const audited = await recordOpsAudit({
      operatorId: gate.operator.id,
      action: FACT_EDIT_AUDIT,
      target: slug,
      detail: {
        editId: edit.id,
        fields: edit.fields,
        stage: edit.stage,
        source: edit.source,
        correctionId: edit.correctionId,
        changeRequestId: edit.changeRequestId,
        correctionResolved: outcome.correctionResolved,
        applied: true,
      },
    });
    const resolvedFlag = outcome.correctionResolved === false ? "&correction=unresolved" : "";
    // A paid tenant's edit waits on an unpublished draft and the owner (ADR-0041).
    const saved = isPaidState(state) ? "saved_paid" : "saved";
    return back(`facts=${saved}&edit=${edit.id}${resolvedFlag}`, audited);
  }

  // resolve_correction
  const id = body.get("id") ?? "";
  const resolution = body.get("resolution") ?? "";
  if (!UUID.test(id) || !(CORRECTION_RESOLUTIONS as readonly string[]).includes(resolution)) return factEditRefusal();
  if (body.get("confirm") !== "1") return back("facts=resolve_unconfirmed");

  let store: AttestationStore | null;
  try {
    store = resolveDeps().attestations;
  } catch {
    store = null;
  }
  if (!store) return back("facts=unavailable");
  let report;
  try {
    report = (await store.corrections.listBySlug(slug)).find((c) => c.id === id);
  } catch {
    return back("facts=unavailable");
  }
  if (!report || report.resolvedAt !== null) return back("facts=correction_not_open");
  const namesArea = (report.fields as readonly string[]).includes("practiceArea");
  const rawSource = body.get("verifiedSource") ?? "";
  const verifiedSource = rawSource === "" ? null : verifiedSourceOf(rawSource);
  if (rawSource !== "" && verifiedSource === null) return factEditRefusal();
  if (namesArea !== (verifiedSource !== null)) return back("facts=correction_needs_source");

  try {
    await store.corrections.resolve(slug, id, {
      resolvedBy: gate.operator.displayName,
      resolvedAt: new Date().toISOString(),
      resolution: resolution as CorrectionResolution,
      ...(verifiedSource ? { verifiedSource } : {}),
    });
  } catch {
    return back("facts=correction_not_open");
  }
  const audited = await recordOpsAudit({
    operatorId: gate.operator.id,
    action: FACT_RESOLVE_AUDIT,
    target: slug,
    detail: { id, resolution, fields: report.fields, ...(verifiedSource ? { verifiedSource } : {}) },
  });
  return back(`facts=resolved_${resolution}`, audited);
}
