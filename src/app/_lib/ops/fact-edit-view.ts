import type { BusinessFacts } from "@/lib/schemas/site";
import type { FactEditField } from "@/lib/providers/db/fact-edits";
import { sourcesFor } from "@/lib/providers/db/fact-edits";
import type { ChangeRequestRow, FactEditRow, FactEditStage } from "@/lib/providers/db/types";
import { loadFactsGate } from "@/app/_lib/accounts/fact-confirm";
import type { FactsGate } from "@/app/_lib/accounts/fact-confirm-gate";
import { changeRequestStore } from "@/app/_lib/change-requests/store";
import { publishStore } from "@/app/_lib/publish/store";
import { attestationStoreFor, CONFIRMABLE_FACT_KEYS, type AttestationStore } from "@/app/_lib/sites/attestations";
import { loadSubscription } from "@/app/_lib/billing/store";
import type { SubscriptionState } from "@/app/_lib/billing/state";
import { factsDigest } from "@/app/_lib/sites/inputs";
import { PRACTICE_AREA_SOURCES } from "@/app/_lib/sites/practice-area-sources";
import { loadProspect, readFactDraft, readRegenerateDiscard, readServedSite, type ProspectRecord } from "@/app/_lib/sites/store";
import { factDraftStatus, type FactDraftStatus } from "@/app/_lib/sites/fact-draft";
import { isPaidState } from "@/app/_lib/sites/facts-confirmed";
import { editableFields, FIELD_HINTS, FIELD_LABELS, formatField, isMultiline, paidTenantHeld, SOURCE_LABELS, stageOf } from "./fact-edit";
import { factEditStore } from "./fact-edit-store";
import { redactLiveLinks } from "./outbox";
import { daysOf, hoursStructurable, type DayValue, type WeekDay } from "./fact-structured";

/**
 * What the fact edit section on /ops/prospects/<slug> shows (issue #99):
 * the editable fields with their current values, the stage and its sources,
 * the owner's open reports and open change requests to link, the edit
 * history, and for a claimed tenant whether the owner's review still holds.
 * Every read fails soft into a line on the page, never a blank page.
 */

export interface FactFieldView {
  readonly key: FactEditField;
  readonly label: string;
  readonly hint: string | null;
  readonly value: string;
  readonly multiline: boolean;
}

export interface OpenCorrectionView {
  readonly id: string;
  readonly fields: readonly string[];
  readonly note: string;
  readonly reportedAt: string;
  /** A report naming the practice area resolves only with a named source. */
  readonly namesArea: boolean;
}

export type EditPlacement = "current" | "replaced" | "not_in_record";

export interface EditHistoryView {
  readonly edit: FactEditRow;
  readonly fieldLabels: readonly string[];
  readonly sourceLabel: string;
  readonly placement: EditPlacement;
}

/**
 * The owner's review after a claim, in operator words:
 *   confirmed      the owner confirmed the facts on record.
 *   needs_rebuild  the facts changed since the site was built: regenerate, then the owner confirms.
 *   needs_owner    the site matches the facts; /account asks the owner to confirm them.
 *   held           an owner report is open (resolve it below).
 *   unavailable    the review could not be read, or the record cannot be confirmed as is.
 */
export type OwnerFactsReview = "confirmed" | "needs_rebuild" | "needs_owner" | "held" | "unavailable" | "off";

export interface OwnerReviewView {
  readonly facts: OwnerFactsReview;
  readonly confirmedAt: string | null;
  /** The owner's publish review against the served version: current, stale, none, or unknown. */
  readonly publish: "current" | "stale" | "none" | "unknown";
}

/**
 * Issue #170: the four list facts as the structured inputs draw them. Hours
 * are null when the record holds a key that is not a weekday, so the form
 * keeps the one-box editor for them rather than drop a line.
 */
export interface StructuredFactsView {
  readonly hours: Readonly<Record<WeekDay, DayValue>> | null;
  readonly areas: readonly string[];
  readonly services: ReadonlyArray<{ readonly name: string; readonly description: string }>;
  readonly licenses: ReadonlyArray<{ readonly kind: string; readonly number: string }>;
}

/** Issue #170: where each fact on record came from and whether the business has confirmed it. */
export interface FactProvenanceView {
  readonly key: FactEditField;
  readonly label: string;
  readonly value: string;
  /** The source the last edit of this field named, or null when no edit touched it (the request or the import set it). */
  readonly source: string | null;
  readonly editedAt: string | null;
  readonly editedBy: string | null;
}

export function structuredFactsOf(facts: BusinessFacts): StructuredFactsView {
  return {
    hours: hoursStructurable(facts.hours) ? daysOf(facts.hours) : null,
    areas: [...(facts.serviceArea ?? [])],
    services: (facts.services ?? []).map((s) => ({ name: s.name, description: s.description ?? "" })),
    licenses: (facts.licenses ?? []).map((l) => ({ kind: l.kind, number: l.number ?? "" })),
  };
}

export function provenanceOf(fields: readonly FactFieldView[], edits: readonly FactEditRow[] | null): FactProvenanceView[] {
  return fields
    .filter((f) => f.value !== "")
    .map((f) => {
      // Newest first: the first edit naming the field is the one that set it.
      const last = edits?.find((e) => (e.fields as readonly string[]).includes(f.key)) ?? null;
      return {
        key: f.key,
        label: f.label,
        value: f.value,
        source: last ? SOURCE_LABELS[last.source] : null,
        editedAt: last ? new Date(last.createdAt).toISOString() : null,
        editedBy: last ? last.operatorName : null,
      };
    });
}

export type FactEditView =
  | { readonly kind: "no_record" }
  | { readonly kind: "unavailable" }
  | {
      readonly kind: "ready";
      readonly stage: FactEditStage;
      /** The 2026-10-28 hold, back only while `FACT_EDIT_DRAFTS_ENABLED` is off. The form is not drawn. */
      readonly held: boolean;
      /** A paying customer (`active`, `past_due`, `canceled`): edits follow INV-9 Option 1 (ADR-0041). */
      readonly paid: boolean;
      /**
       * ADR-0041, paid tenants only: where the edit stands. `ready` is
       * awaiting the owner's confirmation with a draft built; `failed` means
       * the draft did not pass and the live site stays; null when it cannot
       * be read or the tenant has not paid.
       */
      readonly draft: FactDraftStatus | null;
      readonly factsVersion: string;
      readonly fields: readonly FactFieldView[];
      readonly sources: ReadonlyArray<{ readonly value: string; readonly label: string }>;
      readonly corrections: readonly OpenCorrectionView[] | null;
      readonly changeRequests: readonly ChangeRequestRow[] | null;
      readonly history: readonly EditHistoryView[] | null;
      readonly owner: OwnerReviewView | null;
      readonly practiceAreaSources: readonly string[];
      /** Issue #170. Optional so a view built before it still renders the one-box editor. */
      readonly structured?: StructuredFactsView;
      readonly provenance?: readonly FactProvenanceView[];
    };

export function ownerFactsReview(gate: FactsGate): { facts: OwnerFactsReview; confirmedAt: string | null } {
  switch (gate.kind) {
    case "off":
      return { facts: "off", confirmedAt: null };
    case "confirmed":
      return { facts: "confirmed", confirmedAt: gate.confirmedAt };
    case "needs_confirmation":
      return { facts: "needs_owner", confirmedAt: null };
    case "held":
      return { facts: "held", confirmedAt: null };
    case "unavailable":
      return { facts: gate.reason === "site_out_of_date" ? "needs_rebuild" : "unavailable", confirmedAt: null };
  }
}

/** Where an edit's result sits now: the current record, replaced by a later edit, or never reached. */
export function placements(history: readonly FactEditRow[], current: string): EditPlacement[] {
  // Newest first. An edit is replaced when a newer one started from its result.
  return history.map((edit, i) => {
    if (edit.factsAfter === current) return "current";
    return history.slice(0, i).some((newer) => newer.factsBefore === edit.factsAfter) ? "replaced" : "not_in_record";
  });
}

const LABEL_OF: Readonly<Record<string, string>> = {
  ...Object.fromEntries(CONFIRMABLE_FACT_KEYS.map((k) => [k, k])),
  ...FIELD_LABELS,
  displayName: "Business name",
  legalName: "Legal name",
  practiceArea: "Practice area",
  townEvidence: "Town page entries",
};

export function fieldLabel(key: string): string {
  return LABEL_OF[key] ?? key;
}

export interface FactEditViewDeps {
  readonly load?: (slug: string) => Promise<ProspectRecord | null>;
  readonly subscriptionState?: (slug: string) => Promise<SubscriptionState>;
  readonly attestations?: AttestationStore | null;
  readonly changeRequests?: (slug: string) => Promise<ChangeRequestRow[]>;
  readonly edits?: (slug: string) => Promise<FactEditRow[]>;
  readonly gate?: (slug: string) => Promise<FactsGate>;
  readonly publish?: (slug: string) => Promise<OwnerReviewView["publish"]>;
  readonly draftStatus?: (slug: string, factsVersion: string, lastEditAt: string | null) => Promise<FactDraftStatus>;
}

async function draftStatusOf(slug: string, factsVersion: string, lastEditAt: string | null): Promise<FactDraftStatus> {
  const [served, draft, discard] = await Promise.all([readServedSite(slug), readFactDraft(slug), readRegenerateDiscard(slug)]);
  return factDraftStatus({ factsVersion, served, draft, discard, lastEditAt });
}

async function publishReviewState(slug: string): Promise<OwnerReviewView["publish"]> {
  const [review, served] = await Promise.all([publishStore().latestReview(slug), readServedSite(slug)]);
  if (!review) return "none";
  return served !== null && review.siteRef === served.ref ? "current" : "stale";
}

export async function loadFactEditView(slug: string, deps: FactEditViewDeps = {}): Promise<FactEditView> {
  let record: ProspectRecord | null;
  let state: SubscriptionState;
  try {
    record = await (deps.load ?? loadProspect)(slug);
    if (!record) return { kind: "no_record" };
    state = await (deps.subscriptionState ?? (async (s: string) => (await loadSubscription(s)).state))(slug);
  } catch {
    return { kind: "unavailable" };
  }
  const facts: BusinessFacts = record.facts;
  const claimed = state !== "none";
  const stage = stageOf(claimed);
  const factsVersion = factsDigest(facts);
  const soft = async <T,>(read: () => Promise<T>): Promise<T | null> => {
    try {
      return await read();
    } catch {
      return null;
    }
  };

  const store = "attestations" in deps ? (deps.attestations ?? null) : attestationStoreFor();
  const [corrections, requests, edits, owner] = await Promise.all([
    soft(async () => {
      if (!store) throw new Error("no store");
      return (await store.corrections.listBySlug(slug))
        .filter((c) => c.resolvedAt === null)
        .map(
          (c): OpenCorrectionView => ({
            id: c.id,
            fields: c.fields.map(fieldLabel),
            note: redactLiveLinks(c.note),
            reportedAt: c.reportedAt,
            namesArea: (c.fields as readonly string[]).includes("practiceArea"),
          }),
        );
    }),
    soft(async () =>
      (await (deps.changeRequests ?? ((s: string) => changeRequestStore().listForTenant(s)))(slug)).filter((r) => r.status !== "done"),
    ),
    soft(() => (deps.edits ?? ((s: string) => factEditStore().listBySlug(s)))(slug)),
    claimed
      ? (async (): Promise<OwnerReviewView> => {
          const gate = await soft(() => (deps.gate ?? ((s: string) => loadFactsGate(s)))(slug));
          const review = gate ? ownerFactsReview(gate) : { facts: "unavailable" as const, confirmedAt: null };
          const publish = (await soft(() => (deps.publish ?? publishReviewState)(slug))) ?? "unknown";
          return { ...review, publish };
        })()
      : Promise.resolve(null),
  ]);

  const places = edits ? placements(edits, factsVersion) : [];
  const paid = isPaidState(state);
  // The edit that made the facts on record; a draft attempt older than it was for other facts.
  const lastEdit = edits?.find((_, i) => places[i] === "current");
  const lastEditAt = lastEdit ? new Date(lastEdit.createdAt).toISOString() : null;
  const draft = paid ? await soft(() => (deps.draftStatus ?? draftStatusOf)(slug, factsVersion, lastEditAt)) : null;
  const fields: FactFieldView[] = editableFields(stage).map((key) => ({
    key,
    label: FIELD_LABELS[key],
    hint: FIELD_HINTS[key] ?? null,
    value: formatField(facts, key),
    multiline: isMultiline(key),
  }));
  return {
    kind: "ready",
    stage,
    held: paidTenantHeld(state),
    paid,
    draft,
    factsVersion,
    fields,
    sources: sourcesFor(stage).map((value) => ({ value, label: SOURCE_LABELS[value] })),
    corrections,
    changeRequests: requests,
    history: edits
      ? edits.map((edit, i) => ({
          edit,
          fieldLabels: edit.fields.map(fieldLabel),
          sourceLabel: SOURCE_LABELS[edit.source],
          placement: places[i]!,
        }))
      : null,
    owner,
    practiceAreaSources: PRACTICE_AREA_SOURCES,
    structured: structuredFactsOf(facts),
    provenance: provenanceOf(fields, edits),
  };
}
