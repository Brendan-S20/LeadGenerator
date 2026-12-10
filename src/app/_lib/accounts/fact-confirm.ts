import { BusinessFacts } from "@/lib/schemas/site";
import { licensedTitleInNameUnsupported } from "@/lib/industry/offers";
import { formatHours, hoursInWeekOrder } from "@/lib/render/html";
import { refuseSampleTenant } from "@/app/_lib/samples/refuse";
import { factsDigest } from "@/app/_lib/sites/inputs";
import {
  loadProspect as loadProspectFromStore,
  readFactDraft as readFactDraftFromStore,
  readServedSite as readServedFromStore,
  type FactDraft,
  type ProspectRecord,
  type ServedSite,
} from "@/app/_lib/sites/store";
import { draftIsCurrent, FACT_EDIT_DRAFTS_ENABLED, type DraftPromoteOutcome } from "@/app/_lib/sites/fact-draft";
import {
  attestationStoreFor,
  cleanCorrectionNote,
  CORRECTION_NOTE_MAX,
  currentConfirmation,
  isConfirmableFactKey,
  openCorrections,
  recordConfirmation,
  statedFactKeys,
  type AttestationStore,
  type ConfirmableFactKey,
} from "@/app/_lib/sites/attestations";
import { DAY_NAMES, FACT_LABELS, FACTS_ACCEPTS_TEXTS_LINE, FACTS_ATTEST_LABEL, FREE_OFFER_LABELS, PRACTICE_AREA_LABELS, type FactsErrorCode } from "./fact-confirm-copy";
import { FACT_CONFIRM_STEP_ENABLED } from "./fact-confirm-flag";
import type { FactRow, FactsGate, FactsUnavailableReason } from "./fact-confirm-gate";

export { checkoutAllowed, checkoutRefusal, draftPending, type FactRow, type FactsGate, type FactsUnavailableReason } from "./fact-confirm-gate";

/**
 * The confirm step's logic (L10-kk2): what the owner is shown, whether a plan
 * may be chosen, and the two acts, confirm and report. Framework free: the
 * server actions in `src/app/control/account/actions.ts` read the session and
 * the form and call these; tests call them directly with injected deps.
 *
 * What the owner confirms is the facts the site was built from. The step
 * shows the tenant record's facts only when the served site's stored inputs
 * name the same digest (`inputs.factsSha256`, the digest the promote already
 * checks), so the list on the step is the list the site states. When they
 * differ, or there is no built site, or the store cannot be read, the step
 * shows one unavailable line and checkout refuses. Fail closed throughout:
 * nothing here ever answers "confirmed" from a read it could not make.
 *
 * THE DRAFT (docs/03 INV-9, ruled 2026-10-29, Option 1; ADR-0041). When an
 * operator edited a paid tenant's facts, the served site still states the
 * last confirmed facts and an unpublished draft is built from the new ones.
 * Then the step checks the facts against that draft: shown only when the
 * draft is current (built beside what is served now, from the facts on record
 * now, `draftIsCurrent`), and `site_out_of_date` does not apply. With no
 * current draft (none built yet, or its build failed) the step stays
 * unavailable, so the owner is never asked to confirm facts no site was
 * built from. A confirmation of a draft's facts promotes the draft.
 * Issue #520: a current draft of the very facts the live site states (a
 * rebuild of unconfirmed, unedited facts) is offered the same way.
 */

export interface FactsGateDeps {
  /** Defaults to `FACT_CONFIRM_STEP_ENABLED`. */
  readonly enabled?: boolean;
  readonly loadProspect?: (slug: string) => Promise<ProspectRecord | null>;
  /** `ref` is read only to tell whether a draft was built beside this version (ADR-0041). */
  readonly readServedSite?: (slug: string) => Promise<(Pick<ServedSite, "inputs"> & Partial<Pick<ServedSite, "ref">>) | null>;
  /** The guarded store; null is postgres without the provider tables. Defaults to `attestationStoreFor()`. */
  readonly store?: AttestationStore | null;
  readonly now?: () => Date;
  /** The keys a confirmation must cover; defaults to `CONFIRMABLE_FACT_KEYS` (see `currentConfirmation`). */
  readonly confirmableKeys?: readonly string[];
  /** Defaults to `FACT_EDIT_DRAFTS_ENABLED`. */
  readonly draftsEnabled?: boolean;
  readonly readFactDraft?: (slug: string) => Promise<Pick<FactDraft, "basedOn" | "inputs"> | null>;
  /** The promote after a confirmation of a draft's facts. Defaults to `promoteFactDraftNow`. */
  readonly promoteDraft?: (slug: string) => Promise<DraftPromoteOutcome>;
}

// ------------------------------------------------------------ display rows

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : String(value);
}

function linesOf(key: ConfirmableFactKey, facts: BusinessFacts): string[] {
  switch (key) {
    case "hours":
      return hoursInWeekOrder(facts.hours ?? {}).map(([day, value]) => `${DAY_NAMES[day.toLowerCase()] ?? day}: ${formatHours(value)}`);
    case "services":
      return facts.services.map((s) => (s.description ? `${s.name}: ${s.description}` : s.name));
    case "licenses":
      return facts.licenses.map((l) => (l.number ? `${l.kind}: ${l.number}` : l.kind));
    case "priceRanges":
      return facts.priceRanges.map(
        (p) => `${p.label}: $${p.low.toLocaleString("en-US")} to $${p.high.toLocaleString("en-US")}${p.unit ? ` ${p.unit}` : ""}`,
      );
    case "people":
      return facts.people.map((p) => [p.name, p.role, p.credential].filter((part): part is string => !!part).join(", "));
    case "freeOffers":
      // An offer shows with its terms, as the site must place them (16 CFR 251.1(c)).
      return (facts.freeOffers ?? []).map((o) => (o.terms ? `${FREE_OFFER_LABELS[o.kind]}: ${o.terms}` : FREE_OFFER_LABELS[o.kind]));
    case "acceptsTexts":
      return facts.acceptsTexts === true ? [FACTS_ACCEPTS_TEXTS_LINE] : [];
    case "gallery":
      return facts.gallery.map((g) => `${g.caption} (${g.town})`);
    case "townEvidence":
      // Everything the town page prints, so the owner confirms the words themselves.
      return (facts.townEvidence ?? []).flatMap((t) => [
        `${t.town}, a job: ${t.job}`,
        `${t.town}, a local detail: ${t.detail}`,
        `${t.town}, review by ${t.review.author} (${t.review.rating} of 5): ${t.review.body}`,
        // The photo shows as "Photo from <town>", so the owner confirms it by its own description.
        // An entry saved before the description was kept falls back to the short ref.
        ...(t.photo
          ? [`${t.town}, a photo from ${t.town}: ${t.photo.alt ?? `your approved photo ref ${t.photo.mediaId.slice(0, 8)}`}`]
          : []),
      ]);
    case "practiceArea":
      // The approved value label (kk27 item 1), never the stored enum.
      return facts.practiceArea ? [PRACTICE_AREA_LABELS[facts.practiceArea]] : [];
    case "methodology": {
      const m = facts.methodology;
      if (!m) return [];
      return [m.name, ...(m.promise ? [m.promise] : []), ...m.steps.map((s, i) => `${i + 1}. ${s.text ? `${s.title}: ${s.text}` : s.title}`)];
    }
    default: {
      const value = facts[key];
      if (Array.isArray(value)) return value.map(text);
      return [text(value)];
    }
  }
}

/** The step's rows: every fact the record states, in display order, with its label. */
export function factRows(facts: BusinessFacts): FactRow[] {
  return statedFactKeys(facts).map((key) => ({ key, label: FACT_LABELS[key], lines: linesOf(key, facts) }));
}

// ------------------------------------------------------------------ gate

interface Resolved {
  readonly facts: BusinessFacts;
  readonly factsVersion: string;
  readonly store: AttestationStore;
}

async function resolve(slug: string, deps: FactsGateDeps): Promise<{ gate: FactsGate; resolved: Resolved | null }> {
  const unavailable = (reason: FactsUnavailableReason) => ({ gate: { kind: "unavailable", reason } as const, resolved: null });
  const store = "store" in deps ? (deps.store ?? null) : attestationStoreFor();
  if (!store) return unavailable("store_unavailable");

  let prospect: ProspectRecord | null;
  try {
    prospect = await (deps.loadProspect ?? ((s: string) => loadProspectFromStore(s)))(slug);
  } catch {
    return unavailable("read_failed");
  }
  if (!prospect) return unavailable("no_facts");
  const facts = BusinessFacts.parse(prospect.facts);
  if (statedFactKeys(facts).length === 0) return unavailable("no_facts");
  // KK28-N1 (MCL 339.723): a licensed title in the name with no matching
  // licence is refused at the record, so the owner is never asked to confirm
  // it and no plan opens on it. The operator adds the licence, or fixes the name.
  if (licensedTitleInNameUnsupported(facts)) return unavailable("licensed_title_in_name");
  const factsVersion = factsDigest(facts);

  try {
    const open = openCorrections(await store.corrections.listBySlug(slug));
    if (open.length > 0) {
      const reportedAt = open.map((c) => c.reportedAt).sort()[0]!;
      return { gate: { kind: "held", factsVersion, reportedAt }, resolved: null };
    }

    const served = await (deps.readServedSite ?? ((s: string) => readServedFromStore(s)))(slug);
    if (!served) return unavailable("no_site");
    if (!served.inputs) return unavailable("site_without_inputs");
    let draft = false;
    let factsUnchanged = false;
    if (served.inputs.factsSha256 !== factsVersion) {
      // ADR-0041: the facts of a current unpublished draft, or nothing.
      if (!(deps.draftsEnabled ?? FACT_EDIT_DRAFTS_ENABLED)) return unavailable("site_out_of_date");
      const candidate = await (deps.readFactDraft ?? ((s: string) => readFactDraftFromStore(s)))(slug);
      if (!draftIsCurrent(candidate, served.ref ? { ref: served.ref } : null, factsVersion)) {
        return unavailable("site_out_of_date");
      }
      draft = true;
    } else if (deps.draftsEnabled ?? FACT_EDIT_DRAFTS_ENABLED) {
      // Issue #520: a rebuild drafts whenever paid facts are unconfirmed, even
      // when they are the facts the live site was built from. A current draft
      // of those same facts is the owner's to confirm too. Optional here: a
      // failed draft read leaves the step as it was without one.
      const candidate = await (deps.readFactDraft ?? ((s: string) => readFactDraftFromStore(s)))(slug).catch(() => null);
      draft = draftIsCurrent(candidate, served.ref ? { ref: served.ref } : null, factsVersion);
      factsUnchanged = draft;
    }

    const rows = factRows(facts);
    const confirmation = currentConfirmation(await store.attestations.listBySlug(slug), facts, factsVersion, deps.confirmableKeys);
    const resolved = { facts, factsVersion, store };
    const marker = draft ? (factsUnchanged ? ({ draft: true, factsUnchanged: true } as const) : ({ draft: true } as const)) : {};
    if (confirmation) {
      return { gate: { kind: "confirmed", factsVersion, confirmedAt: confirmation.confirmedAt, rows, ...marker }, resolved };
    }
    return { gate: { kind: "needs_confirmation", factsVersion, rows, ...marker }, resolved };
  } catch {
    return unavailable("read_failed");
  }
}

/** The step's state for this tenant. `off` whenever the flag is false, before any read. */
export async function loadFactsGate(slug: string, deps: FactsGateDeps = {}): Promise<FactsGate> {
  if (!(deps.enabled ?? FACT_CONFIRM_STEP_ENABLED)) return { kind: "off" };
  return (await resolve(slug, deps)).gate;
}

// ------------------------------------------------------------------ acts

export type FactsActResult =
  | {
      readonly ok: true;
      /**
       * ADR-0041, only when the confirmed facts were a draft's: `promoted` when
       * the draft replaced the live site, `not_promoted` when it did not (the
       * confirmation stands; the live site is unchanged).
       */
      readonly published?: "promoted" | "not_promoted";
    }
  | { readonly ok: false; readonly error: FactsErrorCode };

function refusalOf(gate: FactsGate): FactsErrorCode {
  if (gate.kind === "held") return "facts_held";
  if (gate.kind === "unavailable") return "facts_unavailable";
  return "facts_unavailable";
}

/**
 * The owner confirms the facts they were shown. Refused unless the step is
 * waiting for a confirmation, the version the page showed is still current,
 * and the box was ticked. Writes one row per stated fact, naming the account.
 *
 * ADR-0041: when the facts are a current draft's, the confirmation is written
 * first and then the draft is promoted (`promoteDraft`, which checks KK6-F5
 * again). Confirming a draft's facts that are already confirmed retries the
 * promote. A promote that does not land leaves the live site as it was.
 */
export async function confirmFacts(
  slug: string,
  input: { readonly factsVersion: string; readonly attested: boolean; readonly accountId: string },
  deps: FactsGateDeps = {},
): Promise<FactsActResult> {
  refuseSampleTenant(slug, "claim");
  if (!(deps.enabled ?? FACT_CONFIRM_STEP_ENABLED)) return { ok: false, error: "facts_unavailable" };
  const { gate, resolved } = await resolve(slug, deps);
  if (gate.kind === "confirmed" && gate.factsVersion === input.factsVersion) {
    return gate.draft ? { ok: true, published: await promoteQuietly(slug, deps) } : { ok: true };
  }
  if (gate.kind !== "needs_confirmation" || !resolved) return { ok: false, error: refusalOf(gate) };
  if (input.factsVersion !== gate.factsVersion) return { ok: false, error: "facts_changed" };
  if (!input.attested) return { ok: false, error: "facts_not_attested" };
  refuseSampleTenant(slug, "claim", resolved.facts);
  await recordConfirmation(
    slug,
    {
      facts: resolved.facts,
      factsVersion: resolved.factsVersion,
      actor: input.accountId,
      wording: FACTS_ATTEST_LABEL,
      now: (deps.now ?? (() => new Date()))(),
    },
    resolved.store,
  );
  return gate.draft ? { ok: true, published: await promoteQuietly(slug, deps) } : { ok: true };
}

/** The draft promote after a confirmation. A throw is `not_promoted`: the confirmation already stands. */
async function promoteQuietly(slug: string, deps: FactsGateDeps): Promise<"promoted" | "not_promoted"> {
  try {
    const promote = deps.promoteDraft ?? (async (s: string) => (await import("@/app/_lib/sites/fact-draft-wiring")).promoteFactDraftNow(s));
    const out = await promote(slug);
    // Issue #520: swapped but not published (the publish row failed) is not live for the owner either.
    return out.kind === "promoted" && out.republished !== false ? "promoted" : "not_promoted";
  } catch {
    return "not_promoted";
  }
}

/**
 * The owner says a fact is wrong. Which facts must be among those the step
 * showed; the note is cleaned and capped, and never edits a fact. Holds
 * checkout until an operator resolves it.
 */
export async function reportFacts(
  slug: string,
  input: { readonly factsVersion: string; readonly fields: readonly string[]; readonly note: string; readonly accountId: string },
  deps: FactsGateDeps = {},
): Promise<FactsActResult> {
  refuseSampleTenant(slug, "claim");
  if (!(deps.enabled ?? FACT_CONFIRM_STEP_ENABLED)) return { ok: false, error: "facts_unavailable" };
  const { gate, resolved } = await resolve(slug, deps);
  if (gate.kind !== "needs_confirmation" || !resolved) return { ok: false, error: refusalOf(gate) };
  if (input.factsVersion !== gate.factsVersion) return { ok: false, error: "facts_changed" };

  const shown = new Set<string>(gate.rows.map((r) => r.key));
  const fields = [...new Set(input.fields)];
  if (fields.some((f) => !isConfirmableFactKey(f) || !shown.has(f))) return { ok: false, error: "facts_report_invalid" };
  const note = cleanCorrectionNote(input.note);
  if (note.length > CORRECTION_NOTE_MAX) return { ok: false, error: "facts_report_invalid" };
  if (fields.length === 0 && note === "") return { ok: false, error: "facts_report_empty" };

  refuseSampleTenant(slug, "claim", resolved.facts);
  await resolved.store.corrections.insert(slug, {
    factsVersion: resolved.factsVersion,
    fields: fields as ConfirmableFactKey[],
    note,
    reportedBy: input.accountId,
    reportedAt: (deps.now ?? (() => new Date()))().toISOString(),
  });
  return { ok: true };
}
