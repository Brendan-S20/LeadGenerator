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
  FACTS_DRAFT_PUBLISH_BUTTON,
  FACTS_DRAFT_PUBLISH_LINE,
  FACTS_DRAFT_PUBLISHED_LINE,
  FACTS_DRAFT_WAITING_LINE,
  factsConfirmedLine,
} from "@/app/_lib/accounts/fact-confirm-copy";
import { noticeDate } from "@/app/_lib/accounts/notices";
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
 */

type FormAction = (formData: FormData) => void | Promise<void>;

export interface FactsStepProps {
  readonly gate: Exclude<FactsGate, { kind: "off" }>;
  readonly confirmAction: FormAction;
  readonly reportAction: FormAction;
  /** `?facts=` after an act: "reported" shows the thank-you line. */
  readonly notice?: string;
  readonly now?: Date;
  /** The business's own zone (`ownerTimeZone`, ADR-0033). Eastern when absent. */
  readonly timeZone?: string;
}

export function FactsStep({ gate, confirmAction, reportAction, notice, now, timeZone }: FactsStepProps) {
  const draft = (gate.kind === "needs_confirmation" || gate.kind === "confirmed") && gate.draft === true;
  return (
    <section className="facts np-card" aria-labelledby="facts-heading">
      <style>{FACTS_CSS}</style>
      <h2 id="facts-heading" className="np-h3">
        {draft ? FACTS_DRAFT_HEADING : FACTS_STEP_HEADING}
      </h2>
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
      {gate.kind === "unavailable" ? <p className="np-body facts-line">{FACTS_UNAVAILABLE_LINE}</p> : null}
      {gate.kind === "held" ? (
        <>
          {notice === "reported" ? (
            <p className="facts-notice" role="status">
              {FACTS_REPORTED_LINE}
            </p>
          ) : null}
          <p className="np-body facts-line">{FACTS_HELD_LINE}</p>
        </>
      ) : null}
      {gate.kind === "confirmed" && !draft ? (
        <p className="facts-notice" role="status">
          {factsConfirmedLine(noticeDate(new Date(gate.confirmedAt), now ?? new Date(), timeZone))}
        </p>
      ) : null}
      {gate.kind === "confirmed" && draft ? (
        <form action={confirmAction} className="facts-confirm">
          {notice === "publish_waiting" ? null : <p className="np-body facts-line">{FACTS_DRAFT_PUBLISH_LINE}</p>}
          <input type="hidden" name="factsVersion" value={gate.factsVersion} />
          <button type="submit" className="np-btn np-btn-primary np-btn-block">
            {FACTS_DRAFT_PUBLISH_BUTTON}
          </button>
        </form>
      ) : null}
      {gate.kind === "needs_confirmation" ? (
        <>
          <p className="np-body facts-intro">{draft ? FACTS_DRAFT_INTRO : FACTS_STEP_INTRO}</p>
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
`;
