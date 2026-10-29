import { BusinessFacts } from "@/lib/schemas/site";
import {
  FACT_EDIT_FIELDS,
  OWNER_ONLY_EDIT_FIELDS,
  PUBLIC_EDIT_FIELDS,
  sourcesFor,
  type FactEditField,
} from "@/lib/providers/db/fact-edits";
import type { FactEditRow, FactEditSource, FactEditStage, FactEditsTable } from "@/lib/providers/db/types";
import { factsDigest } from "@/app/_lib/sites/inputs";
import type { ProspectRecord } from "@/app/_lib/sites/store";
import type { AttestationStore, FactCorrectionRecord } from "@/app/_lib/sites/attestations";
import type { ChangeRequestRow } from "@/lib/providers/db/types";
import type { SubscriptionState } from "@/app/_lib/billing/state";
import { isPaidState } from "@/app/_lib/sites/facts-confirmed";
import { FACT_EDIT_DRAFTS_ENABLED } from "@/app/_lib/sites/fact-draft-flag";

/**
 * Operator fact edits from /ops/prospects/<slug> (issue #99, ADR-0039). The
 * rules, pure where they can be, and the one act that applies them.
 *
 * BEFORE A CLAIM (subscription state `none`) the operator edits the preview
 * record directly, public facts only (`PUBLIC_EDIT_FIELDS`), and names where
 * the fact came from: the business's own website, a public registry, or the
 * business asking us. Never a Google value (INV-21).
 *
 * AFTER A CLAIM the edit is a recorded correction on the owner's word: the
 * source names the owner's report, their change request, or their contact
 * outside the app. Proof claims (`OWNER_ONLY_EDIT_FIELDS`) open only here.
 * The edit changes the facts digest, so the owner's confirmation no longer
 * covers the facts (`currentConfirmation`) and /account asks them again; the
 * publish review goes stale when the site is rebuilt. Nothing here records
 * a confirmation, and nothing reads an edit as one (ADR-0003, INV-9).
 *
 * A PAID TENANT (`active`, `past_due`, `canceled`) follows INV-9's
 * 2026-10-29 Option 1 order (ADR-0041): the edit is the same post-claim
 * correction, the live site keeps serving the last confirmed build, the
 * regenerate writes an unpublished draft from the new facts, and the owner's
 * confirmation of the draft's facts promotes it.
 *
 * Every edit is one `fact_edits` row (field names, stage, source, the facts
 * digest before and after, never a value) written BEFORE the facts, so no
 * edit lands without its row, and one `ops_audit` row (slug and field names,
 * no values) after.
 */

export const FIELD_LABELS: Readonly<Record<FactEditField, string>> = {
  phone: "Phone",
  email: "Email",
  street: "Street",
  city: "City",
  region: "State",
  postalCode: "ZIP code",
  serviceArea: "Service area",
  hours: "Hours",
  services: "Services",
  description: "Description",
  yearFounded: "Year founded",
  licenses: "Licenses",
  insuranceLiability: "Liability insurance",
  certifications: "Certifications",
  warranty: "Warranty",
  financing: "Financing",
  responsePromise: "Response promise",
  diagnosticFee: "Diagnostic fee",
  specialties: "Specialties",
  brands: "Brands",
  differentiators: "What sets them apart",
};

/** How each list field is typed, one item per line. */
export const FIELD_HINTS: Readonly<Partial<Record<FactEditField, string>>> = {
  serviceArea: "One place per line.",
  hours: "One day per line, as Day: hours. Example: Mon: 8am to 5pm",
  services: "One service per line, as Name: short description. The description is optional.",
  licenses: "One license per line, as Kind: number. The number is optional.",
  certifications: "One per line.",
  specialties: "One per line.",
  brands: "One per line.",
  differentiators: "One per line.",
  yearFounded: "Four digits, or blank.",
};

export const SOURCE_LABELS: Readonly<Record<FactEditSource, string>> = {
  business_website: "The business's own website",
  public_registry: "A public registry (license board, Secretary of State)",
  business_request: "The business asked us to fix it",
  owner_correction: "The owner's report that a fact is wrong",
  owner_change_request: "The owner's change request",
  owner_contact: "The owner asked by email or phone",
};

const LINE_FIELDS = new Set<FactEditField>(["serviceArea", "certifications", "specialties", "brands", "differentiators"]);
const PAIR_FIELDS = new Set<FactEditField>(["hours", "services", "licenses"]);
const LONG_FIELDS = new Set<FactEditField>(["description"]);

export const TEXT_MAX = 300;
export const LONG_TEXT_MAX = 2000;
export const LINES_MAX = 40;

/**
 * Whether a paid tenant's fact edit is refused. INV-9 ruled A (2026-10-28)
 * held every one; Option 1 (2026-10-29, ADR-0041) lifts the hold now that the
 * draft rebuild and confirm-against-draft path exists. The hold returns only
 * if `FACT_EDIT_DRAFTS_ENABLED` is turned off, because without the draft path
 * an edit would strand the tenant (KK6-F5 refuses the rebuild, and the
 * confirm step refuses facts the served site was not built from).
 */
export function paidTenantHeld(state: SubscriptionState, draftsEnabled: boolean = FACT_EDIT_DRAFTS_ENABLED): boolean {
  return isPaidState(state) && !draftsEnabled;
}

export function stageOf(claimed: boolean): FactEditStage {
  return claimed ? "post_claim" : "pre_claim";
}

/** The fields an operator may edit at this stage, in form order. */
export function editableFields(stage: FactEditStage): readonly FactEditField[] {
  return stage === "pre_claim" ? PUBLIC_EDIT_FIELDS : FACT_EDIT_FIELDS;
}

export function isMultiline(field: FactEditField): boolean {
  return LINE_FIELDS.has(field) || PAIR_FIELDS.has(field) || LONG_FIELDS.has(field);
}

function oneLine(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
}

/** The field's current value as the form shows it. */
export function formatField(facts: BusinessFacts, field: FactEditField): string {
  const value = (facts as Record<string, unknown>)[field];
  if (value === undefined || value === null) return "";
  switch (field) {
    case "serviceArea":
    case "certifications":
    case "specialties":
    case "brands":
    case "differentiators":
      return (value as string[]).map(oneLine).join("\n");
    case "hours":
      return Object.entries(value as Record<string, string>)
        .map(([day, hours]) => `${oneLine(day)}: ${oneLine(hours)}`)
        .join("\n");
    case "services":
      return (value as { name: string; description?: string }[])
        .map((s) => (s.description ? `${oneLine(s.name)}: ${oneLine(s.description)}` : oneLine(s.name)))
        .join("\n");
    case "licenses":
      return (value as { kind: string; number?: string }[])
        .map((l) => (l.number ? `${oneLine(l.kind)}: ${oneLine(l.number)}` : oneLine(l.kind)))
        .join("\n");
    case "yearFounded":
      return String(value);
    case "description":
      return String(value).replace(/\r\n?/g, "\n").trim();
    default:
      return oneLine(String(value));
  }
}

/** The submitted text, normalized the way `formatField` writes it, so an untouched field compares equal. */
export function normalizeSubmitted(field: FactEditField, raw: string): string {
  const text = raw.replace(/\r\n?/g, "\n");
  if (LONG_FIELDS.has(field)) return text.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, "").trim();
  if (!isMultiline(field)) return oneLine(text);
  return text
    .split("\n")
    .map(oneLine)
    .filter((l) => l !== "")
    .map((l) => (PAIR_FIELDS.has(field) ? l.replace(/\s*:\s*/, ": ") : l))
    .join("\n");
}

export type FieldParse = { ok: true; value: unknown } | { ok: false };

function splitPair(line: string): [string, string | undefined] {
  const at = line.indexOf(":");
  if (at < 0) return [line.trim(), undefined];
  const head = line.slice(0, at).trim();
  const tail = line.slice(at + 1).trim();
  return [head, tail === "" ? undefined : tail];
}

/** One field's typed text as its `BusinessFacts` value; `undefined` clears an optional fact. */
export function parseField(field: FactEditField, text: string): FieldParse {
  const max = LONG_FIELDS.has(field) ? LONG_TEXT_MAX : TEXT_MAX;
  if (!isMultiline(field) || LONG_FIELDS.has(field)) {
    if (text.length > max) return { ok: false };
    if (text === "") return { ok: true, value: undefined };
    if (field === "yearFounded") {
      if (!/^\d{4}$/.test(text)) return { ok: false };
      const year = Number(text);
      return year >= 1700 && year <= new Date().getUTCFullYear() ? { ok: true, value: year } : { ok: false };
    }
    if (field === "phone" && !/^[0-9+().\-\s]+$/.test(text)) return { ok: false };
    if (field === "phone") {
      const digits = text.replace(/\D/g, "").length;
      if (digits < 7 || digits > 15) return { ok: false };
    }
    return { ok: true, value: text };
  }
  const lines = text === "" ? [] : text.split("\n");
  if (lines.length > LINES_MAX || lines.some((l) => l.length > TEXT_MAX)) return { ok: false };
  switch (field) {
    case "hours": {
      if (lines.length === 0) return { ok: true, value: undefined };
      const out: Record<string, string> = {};
      for (const line of lines) {
        const [day, hours] = splitPair(line);
        if (!day || !hours || day in out) return { ok: false };
        out[day] = hours;
      }
      return { ok: true, value: out };
    }
    case "services":
      return {
        ok: true,
        value: lines.map((line) => {
          const [name, description] = splitPair(line);
          return description ? { name, description } : { name };
        }),
      };
    case "licenses":
      return {
        ok: true,
        value: lines.map((line) => {
          const [kind, number] = splitPair(line);
          return number ? { kind, number } : { kind };
        }),
      };
    default:
      return { ok: true, value: lines };
  }
}

export type FactEditRefusal =
  | "no_record"
  | "stale_form"
  | "no_change"
  | "invalid_value"
  | "field_not_editable"
  | "source_not_allowed"
  | "correction_not_open"
  | "correction_needs_source"
  | "change_request_not_open"
  | "ledger_failed"
  | "facts_unsaved"
  | "paid_tenant_held";

export interface FactEditPlan {
  readonly fields: readonly FactEditField[];
  readonly next: BusinessFacts;
  readonly before: string;
  readonly after: string;
}

/**
 * Which fields the operator changed and the facts they make, or why not.
 * Only a field whose submitted text differs from what the form showed is a
 * change; a field not on the form is untouched.
 */
export function planFactEdit(
  current: BusinessFacts,
  stage: FactEditStage,
  submitted: Readonly<Partial<Record<string, string>>>,
): { ok: true; plan: FactEditPlan } | { ok: false; reason: FactEditRefusal } {
  const allowed = new Set<string>(editableFields(stage));
  const changed: FactEditField[] = [];
  const next: Record<string, unknown> = { ...current };
  for (const field of FACT_EDIT_FIELDS) {
    const raw = submitted[field];
    if (raw === undefined) continue;
    const text = normalizeSubmitted(field, raw);
    if (text === formatField(current, field)) continue;
    if (!allowed.has(field)) return { ok: false, reason: "field_not_editable" };
    const parsed = parseField(field, text);
    if (!parsed.ok) return { ok: false, reason: "invalid_value" };
    if (parsed.value === undefined) delete next[field];
    else next[field] = parsed.value;
    changed.push(field);
  }
  if (changed.length === 0) return { ok: false, reason: "no_change" };
  const result = BusinessFacts.safeParse(next);
  if (!result.success) return { ok: false, reason: "invalid_value" };
  const before = factsDigest(current);
  const after = factsDigest(result.data);
  if (before === after) return { ok: false, reason: "no_change" };
  return { ok: true, plan: { fields: changed, next: result.data, before, after } };
}

export function sourceAllowed(stage: FactEditStage, source: string): source is FactEditSource {
  return (sourcesFor(stage) as readonly string[]).includes(source);
}

/** A report naming the practice area resolves only with a named source (ruling kk27 item 2), so an edit never closes one. */
export function correctionLinkable(report: FactCorrectionRecord): boolean {
  return report.resolvedAt === null && !(report.fields as readonly string[]).includes("practiceArea");
}

export interface FactEditRequest {
  readonly slug: string;
  readonly stage: FactEditStage;
  /** The facts version the form was drawn from. */
  readonly factsVersion: string;
  readonly submitted: Readonly<Partial<Record<string, string>>>;
  readonly source: string;
  readonly correctionId: string | null;
  readonly changeRequestId: string | null;
  readonly operator: { readonly id: string; readonly displayName: string };
}

export interface FactEditDeps {
  readonly load: (slug: string) => Promise<ProspectRecord | null>;
  readonly save: (record: ProspectRecord) => Promise<void>;
  readonly ledger: FactEditsTable;
  readonly attestations: AttestationStore | null;
  readonly changeRequests: (slug: string) => Promise<readonly ChangeRequestRow[]>;
  readonly now: () => Date;
}

export type FactEditOutcome =
  | { readonly ok: true; readonly edit: FactEditRow; readonly correctionResolved: boolean | null }
  | { readonly ok: false; readonly reason: FactEditRefusal; readonly edit?: FactEditRow };

/** The one act. Writes the ledger row, then the facts, then resolves a linked report. */
export async function applyFactEdit(req: FactEditRequest, deps: FactEditDeps): Promise<FactEditOutcome> {
  const record = await deps.load(req.slug);
  if (!record) return { ok: false, reason: "no_record" };
  if (factsDigest(record.facts) !== req.factsVersion) return { ok: false, reason: "stale_form" };

  const planned = planFactEdit(record.facts, req.stage, req.submitted);
  if (!planned.ok) return planned;
  if (!sourceAllowed(req.stage, req.source)) return { ok: false, reason: "source_not_allowed" };
  const source: FactEditSource = req.source;

  // The links: before a claim there is nothing to name; after, the named
  // report must be open and this tenant's, and the request this tenant's and not done.
  if (req.stage === "pre_claim" && (req.correctionId !== null || req.changeRequestId !== null)) {
    return { ok: false, reason: "source_not_allowed" };
  }
  if (source === "owner_correction" && req.correctionId === null) return { ok: false, reason: "correction_not_open" };
  if (source === "owner_change_request" && req.changeRequestId === null) return { ok: false, reason: "change_request_not_open" };
  if (req.correctionId !== null) {
    if (!deps.attestations) return { ok: false, reason: "correction_not_open" };
    const report = (await deps.attestations.corrections.listBySlug(req.slug)).find((c) => c.id === req.correctionId);
    if (!report || report.resolvedAt !== null) return { ok: false, reason: "correction_not_open" };
    if (!correctionLinkable(report)) return { ok: false, reason: "correction_needs_source" };
  }
  if (req.changeRequestId !== null) {
    const request = (await deps.changeRequests(req.slug)).find((r) => r.id === req.changeRequestId);
    if (!request || request.status === "done") return { ok: false, reason: "change_request_not_open" };
  }

  const at = deps.now();
  let edit: FactEditRow;
  try {
    edit = await deps.ledger.insert(req.slug, {
      operatorId: req.operator.id,
      operatorName: req.operator.displayName,
      stage: req.stage,
      source,
      fields: planned.plan.fields,
      factsBefore: planned.plan.before,
      factsAfter: planned.plan.after,
      correctionId: req.correctionId,
      changeRequestId: req.changeRequestId,
      createdAt: at,
    });
  } catch {
    return { ok: false, reason: "ledger_failed" };
  }

  try {
    await deps.save({ ...record, facts: planned.plan.next });
  } catch {
    // The row stands with an after digest the record never reached: the
    // history shows it as not applied, and the audit names it.
    return { ok: false, reason: "facts_unsaved", edit };
  }

  let correctionResolved: boolean | null = null;
  if (req.correctionId !== null && deps.attestations) {
    try {
      await deps.attestations.corrections.resolve(req.slug, req.correctionId, {
        resolvedBy: req.operator.displayName,
        resolvedAt: at.toISOString(),
        resolution: "facts_updated",
      });
      correctionResolved = true;
    } catch {
      correctionResolved = false;
    }
  }
  return { ok: true, edit, correctionResolved };
}
