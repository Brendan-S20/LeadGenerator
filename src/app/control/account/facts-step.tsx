import type { FactsGate } from "@/app/_lib/accounts/fact-confirm-gate";
import {
  FACTS_ATTEST_LABEL,
  FACTS_CONFIRM_BUTTON,
  FACTS_HELD_LINE,
  FACTS_REPORT_BUTTON,
  FACTS_REPORT_FIELDS_LEGEND,
  FACTS_REPORT_NOTE_HELP,
  FACTS_REPORT_NOTE_LABEL,
  FACTS_REPORT_SUMMARY,
  FACTS_REPORTED_LINE,
  FACTS_STEP_HEADING,
  FACTS_STEP_INTRO,
  FACTS_UNAVAILABLE_LINE,
  FACTS_DRAFT_CONFIRM_BUTTON,
  FACTS_DRAFT_HEADING,
  FACTS_DRAFT_INTRO,
  FACTS_REBUILD_DRAFT_HEADING,
  FACTS_REBUILD_DRAFT_INTRO,
  FACTS_DRAFT_PUBLISH_BUTTON,
  FACTS_DRAFT_PUBLISH_LINE,
  FACTS_DRAFT_PUBLISHED_LINE,
  FACTS_DRAFT_WAITING_LINE,
  factsConfirmedLine,
} from "@/app/_lib/accounts/fact-confirm-copy";
import { noticeDate } from "@/app/_lib/accounts/notices";
import type { OwnerAddressView } from "@/app/_lib/accounts/owner-address";
import {
  CITY_MAX,
  isOwnerAddressErrorCode,
  OWNER_ADDRESS_ATTEST_LINE,
  OWNER_ADDRESS_BUTTON,
  OWNER_ADDRESS_CITY_LABEL,
  OWNER_ADDRESS_ERROR_LINES,
  OWNER_ADDRESS_HEADING,
  OWNER_ADDRESS_ON_RECORD_LABEL,
  OWNER_ADDRESS_SAVED_LINE,
  OWNER_ADDRESS_STREET_HELP,
  OWNER_ADDRESS_STREET_LABEL,
  OWNER_ADDRESS_ZIP_LABEL,
  ownerAddressWhyLine,
  STREET_MAX,
  type OwnerAddressErrorCode,
} from "@/app/_lib/accounts/owner-address-copy";
import { CORRECTION_NOTE_MAX } from "@/app/_lib/sites/attestations";

/**
 * The confirm step on /account (L10-kk2): after sign-in, before a plan can be
 * chosen. A pure render of the gate `page.tsx` loaded; the two actions are
 * passed in. Server markup only: the report form sits in a native
 * `<details>`, so no client script is needed.
 *
 * The owner sees every fact the site states and either ticks the box and
 * confirms, or says which facts are wrong and what they should say. They
 * never edit a fact here. Every string is a placeholder from
 * `fact-confirm-copy.ts`, and none of this renders while the flag is off
 * (`page.tsx` passes no gate then).
 *
 * ADR-0041: a gate with `draft` is a paid owner's updated facts, checked
 * against an unpublished draft. The heading, intro and button say the live
 * site stays as it is until they confirm, and confirming publishes. Once
 * confirmed, if the draft is still not live, one button tries the publish
 * again.
 *
 * Issue #227: the owner address step sits at the top of this section when a
 * state license rule needs the business street address and none is on
 * record (`ownerAddressView`). One why line, one street field, the city and
 * ZIP only when the record has none, and an inline message for a refusal.
 * It renders with or without the confirm gate: a paid tenant with no draft
 * has no gate here and still gets the step, since publish needs the street.
 */

type FormAction = (formData: FormData) => void | Promise<void>;

export interface OwnerAddressStepProps {
  readonly view: OwnerAddressView;
  readonly action: FormAction;
  /** `?address=` after a save: "saved", or a refusal code. */
  readonly notice?: string;
}

export interface FactsStepProps {
  /** Null when only the address step shows (the confirm gate is off or not read). */
  readonly gate: Exclude<FactsGate, { kind: "off" }> | null;
  readonly confirmAction: FormAction;
  readonly reportAction: FormAction;
  /** `?facts=` after an act: "reported" shows the thank-you line. */
  readonly notice?: string;
  readonly now?: Date;
  /** The business's own zone (`ownerTimeZone`, ADR-0033). Eastern when absent. */
  readonly timeZone?: string;
  /** Issue #227: the owner address step, when the page read one. */
  readonly address?: OwnerAddressStepProps;
  /**
   * The public site is up on its published version. False (a fact change
   * saved over a version the host cannot pin, or no live site): the draft
   * intro, which says the live site has not changed, is not shown.
   */
  readonly liveSiteUp?: boolean;
}

/** Whether the address step draws anything for this view and notice. */
export function ownerAddressShows(address: OwnerAddressStepProps | undefined): boolean {
  if (!address) return false;
  return address.view.kind === "needed" || (address.view.kind === "saved" && address.notice === "saved");
}

const STREET_ERRORS: readonly OwnerAddressErrorCode[] = ["street_empty", "street_po_box", "street_invalid", "street_too_long"];

export function OwnerAddressStep({ view, action, notice }: OwnerAddressStepProps) {
  if (view.kind === "hidden") return null;
  if (view.kind === "saved") {
    return notice === "saved" ? (
      <p className="facts-notice" role="status" id="owner-address">
        {OWNER_ADDRESS_SAVED_LINE}
      </p>
    ) : null;
  }
  const error = isOwnerAddressErrorCode(notice) ? notice : null;
  const streetError = error !== null && STREET_ERRORS.includes(error) ? error : null;
  const cityError = error === "city_missing";
  const zipError = error === "zip_invalid";
  const onRecord = [view.city, [view.region, view.postalCode].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  return (
    <form action={action} className="facts-address" id="owner-address" aria-labelledby="owner-address-h" noValidate>
      <h3 id="owner-address-h">{OWNER_ADDRESS_HEADING}</h3>
      <p className="np-body facts-line">{ownerAddressWhyLine(view.stateName, view.citation)}</p>
      {error === "address_unavailable" ? (
        <p className="np-error facts-address-error" role="alert">
          {OWNER_ADDRESS_ERROR_LINES.address_unavailable}
        </p>
      ) : null}
      <div className="np-field">
        <label htmlFor="owner-street">{OWNER_ADDRESS_STREET_LABEL}</label>
        <input
          id="owner-street"
          name="street"
          type="text"
          autoComplete="address-line1"
          maxLength={STREET_MAX}
          required
          className="np-input"
          aria-invalid={streetError ? true : undefined}
          aria-describedby={streetError ? "owner-street-help owner-street-error" : "owner-street-help"}
        />
        <p className="np-help" id="owner-street-help">
          {OWNER_ADDRESS_STREET_HELP}
        </p>
        {streetError ? (
          <p className="np-error facts-address-error" id="owner-street-error" role="alert">
            {OWNER_ADDRESS_ERROR_LINES[streetError]}
          </p>
        ) : null}
      </div>
      {view.city === null ? (
        <div className="np-field">
          <label htmlFor="owner-city">{OWNER_ADDRESS_CITY_LABEL}</label>
          <input
            id="owner-city"
            name="city"
            type="text"
            autoComplete="address-level2"
            maxLength={CITY_MAX}
            required
            className="np-input"
            aria-invalid={cityError ? true : undefined}
            aria-describedby={cityError ? "owner-city-error" : undefined}
          />
          {cityError ? (
            <p className="np-error facts-address-error" id="owner-city-error" role="alert">
              {OWNER_ADDRESS_ERROR_LINES.city_missing}
            </p>
          ) : null}
        </div>
      ) : null}
      {view.postalCode === null ? (
        <div className="np-field">
          <label htmlFor="owner-zip">{OWNER_ADDRESS_ZIP_LABEL}</label>
          <input
            id="owner-zip"
            name="postalCode"
            type="text"
            inputMode="numeric"
            autoComplete="postal-code"
            maxLength={10}
            required
            className="np-input facts-zip"
            aria-invalid={zipError ? true : undefined}
            aria-describedby={zipError ? "owner-zip-error" : undefined}
          />
          {zipError ? (
            <p className="np-error facts-address-error" id="owner-zip-error" role="alert">
              {OWNER_ADDRESS_ERROR_LINES.zip_invalid}
            </p>
          ) : null}
        </div>
      ) : null}
      {view.city !== null || view.postalCode !== null ? (
        <dl className="facts-address-record">
          <dt>{OWNER_ADDRESS_ON_RECORD_LABEL}</dt>
          <dd>{onRecord}</dd>
        </dl>
      ) : null}
      <p className="np-small facts-address-attest">{OWNER_ADDRESS_ATTEST_LINE}</p>
      <button type="submit" className="np-btn np-btn-primary">
        {OWNER_ADDRESS_BUTTON}
      </button>
    </form>
  );
}

export function FactsStep({ gate, confirmAction, reportAction, notice, now, timeZone, address, liveSiteUp = true }: FactsStepProps) {
  if (!gate && !ownerAddressShows(address)) return null;
  const draft = gate !== null && (gate.kind === "needs_confirmation" || gate.kind === "confirmed") && gate.draft === true;
  const unchanged = draft && gate !== null && (gate.kind === "needs_confirmation" || gate.kind === "confirmed") && gate.factsUnchanged === true;
  const draftHeading = unchanged ? FACTS_REBUILD_DRAFT_HEADING : FACTS_DRAFT_HEADING;
  const draftIntro = unchanged ? FACTS_REBUILD_DRAFT_INTRO : FACTS_DRAFT_INTRO;
  return (
    <section className="facts np-card" aria-labelledby="facts-heading">
      <style>{FACTS_CSS}</style>
      <h2 id="facts-heading" className="np-h3">
        {draft ? draftHeading : FACTS_STEP_HEADING}
      </h2>
      {address ? <OwnerAddressStep {...address} /> : null}
      {notice === "published" ? (
        <p className="facts-notice" role="status">
          {FACTS_DRAFT_PUBLISHED_LINE}
        </p>
      ) : null}
      {notice === "publish_waiting" ? (
        <p className="facts-notice" role="status">
          {FACTS_DRAFT_WAITING_LINE}
        </p>
      ) : null}
      {gate?.kind === "unavailable" ? <p className="np-body facts-line">{FACTS_UNAVAILABLE_LINE}</p> : null}
      {gate?.kind === "held" ? (
        <>
          {notice === "reported" ? (
            <p className="facts-notice" role="status">
              {FACTS_REPORTED_LINE}
            </p>
          ) : null}
          <p className="np-body facts-line">{FACTS_HELD_LINE}</p>
        </>
      ) : null}
      {gate?.kind === "confirmed" && !draft ? (
        <p className="facts-notice" role="status">
          {factsConfirmedLine(noticeDate(new Date(gate.confirmedAt), now ?? new Date(), timeZone))}
        </p>
      ) : null}
      {gate?.kind === "confirmed" && draft ? (
        <form action={confirmAction} className="facts-confirm">
          {notice === "publish_waiting" ? null : <p className="np-body facts-line">{FACTS_DRAFT_PUBLISH_LINE}</p>}
          <input type="hidden" name="factsVersion" value={gate.factsVersion} />
          <button type="submit" className="np-btn np-btn-primary np-btn-block">
            {FACTS_DRAFT_PUBLISH_BUTTON}
          </button>
        </form>
      ) : null}
      {gate?.kind === "needs_confirmation" ? (
        <>
          {draft && !liveSiteUp ? null : <p className="np-body facts-intro">{draft ? draftIntro : FACTS_STEP_INTRO}</p>}
          <dl className="facts-list">
            {gate.rows.map((row) => (
              <div className="facts-row" key={row.key}>
                <dt>{row.label}</dt>
                <dd>
                  {row.lines.length === 1 ? (
                    row.lines[0]
                  ) : (
                    <ul>
                      {row.lines.map((line, i) => (
                        <li key={`${row.key}-${i}`}>{line}</li>
                      ))}
                    </ul>
                  )}
                </dd>
              </div>
            ))}
          </dl>

          <form action={confirmAction} className="facts-confirm">
            <input type="hidden" name="factsVersion" value={gate.factsVersion} />
            <label className="facts-attest">
              <input type="checkbox" name="attest" value="yes" required />
              <span>{FACTS_ATTEST_LABEL}</span>
            </label>
            <button type="submit" className="np-btn np-btn-primary np-btn-block">
              {draft ? FACTS_DRAFT_CONFIRM_BUTTON : FACTS_CONFIRM_BUTTON}
            </button>
          </form>

          <details className="facts-report">
            <summary>{FACTS_REPORT_SUMMARY}</summary>
            <form action={reportAction}>
              <input type="hidden" name="factsVersion" value={gate.factsVersion} />
              <fieldset>
                <legend>{FACTS_REPORT_FIELDS_LEGEND}</legend>
                <div className="facts-choices">
                  {gate.rows.map((row) => (
                    <label key={`wrong-${row.key}`}>
                      <input type="checkbox" name="wrong" value={row.key} />
                      <span>{row.label}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <div className="np-field">
                <label htmlFor="facts-note">{FACTS_REPORT_NOTE_LABEL}</label>
                <textarea id="facts-note" name="note" rows={4} maxLength={CORRECTION_NOTE_MAX} className="np-input" />
                <p className="np-help">{FACTS_REPORT_NOTE_HELP}</p>
              </div>
              <button type="submit" className="np-btn np-btn-ghost">
                {FACTS_REPORT_BUTTON}
              </button>
            </form>
          </details>
        </>
      ) : null}
    </section>
  );
}

export const FACTS_CSS = `
.facts{margin:0 0 24px}
.facts h2{margin:0 0 8px}
.facts-intro,.facts-line{margin:0 0 14px;max-width:62ch}
.facts-notice{margin:0 0 12px;padding:12px 14px;border:1.5px solid var(--np-accent);border-radius:var(--np-radius-m);background:var(--np-surface-alt)}
.facts-list{margin:0 0 18px}
.facts-row{display:grid;grid-template-columns:minmax(120px,34%) 1fr;gap:12px;padding:10px 0;border-bottom:1px solid var(--np-line)}
.facts-row:last-child{border-bottom:0}
.facts-row dt{color:var(--np-ink-muted);font-weight:600}
.facts-row dd{margin:0;overflow-wrap:anywhere}
.facts-row ul{margin:0;padding-left:18px}
.facts-row li+li{margin-top:4px}
@media (max-width:520px){.facts-row{grid-template-columns:1fr;gap:2px}}
.facts-attest{display:flex;gap:10px;align-items:flex-start;margin:0 0 14px;font-weight:600;line-height:1.45;cursor:pointer}
.facts-attest input,.facts-choices input{width:20px;height:20px;margin:2px 0 0;flex:0 0 auto;accent-color:var(--np-accent)}
.facts-report{margin-top:18px;border-top:1px solid var(--np-line);padding-top:14px}
.facts-report summary{cursor:pointer;font-weight:700;min-height:44px;display:flex;align-items:center}
.facts-report fieldset{border:0;margin:10px 0 14px;padding:0}
.facts-report legend{font-weight:700;font-size:14px;margin-bottom:8px;padding:0}
.facts-choices{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:6px 14px}
.facts-choices label{display:flex;gap:8px;align-items:flex-start;min-height:32px;cursor:pointer}
.facts-report textarea{resize:vertical;min-height:96px;font-family:inherit}
.facts-address{margin:0 0 20px;padding:16px;border:1.5px solid var(--np-line);border-radius:var(--np-radius-m);background:var(--np-surface-alt)}
.facts-address h3{margin:0 0 6px;font-size:18px;line-height:1.3}
.facts-address .np-field{margin:0 0 14px;max-width:460px}
.facts-address-error{margin:6px 0 0}
.facts-zip{max-width:160px}
.facts-address-record{margin:0 0 14px}
.facts-address-record dt{color:var(--np-ink-muted);font-weight:600;font-size:14px}
.facts-address-record dd{margin:2px 0 0;overflow-wrap:anywhere}
.facts-address-attest{margin:0 0 12px;max-width:62ch}
`;
