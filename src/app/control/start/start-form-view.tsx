import type { FormEventHandler, ReactNode } from "react";
import { INTAKE_FIELDS, INTAKE_HONEYPOT, INTAKE_MAX, INTAKE_TRADES, OTHER_TRADE, tradeNeedsHours, tradeNeedsLicense, tradeNeedsStreet, type IntakeErrors, type IntakeField, type IntakeValues } from "@/app/_lib/intake/schema";
import type { IntakeState } from "@/app/_lib/intake/submit";
import { US_STATE_LIST } from "@/lib/geo/us-states";
import {
  START_BESIDE_BUTTON,
  START_BUTTON,
  START_CONSENT,
  START_ERROR_SUMMARY,
  START_EYEBROW,
  START_HEADING,
  START_HELP,
  START_LABELS,
  START_LEAD,
  START_LIMITED,
  START_SECTIONS,
  START_SENT_BUSINESS_DAYS,
  START_SENT_EYEBROW,
  START_SENT_HEADING,
  START_SENT_HOME,
  START_SENT_LEAD,
  START_SENT_NO_CHARGE,
  START_SENT_STEPS,
  START_UNAVAILABLE,
} from "./copy";
import { StartSubmit } from "./start-submit";

/**
 * The /start form as plain markup: labels above inputs, one column on a
 * phone, two from 1024px, every error beside its field and summarised at the
 * top. No hooks, so it renders in a test and before hydration alike. The
 * client wrapper (`./start-form`) only feeds it the action's last state.
 */

/** The two selects that decide whether hours, emergency calls, license and street are required. */
export type PickedNow = { trade?: string; state?: string };

type FormAction = string | ((formData: FormData) => void | Promise<void>);

export interface StartFormViewProps {
  state: IntakeState;
  action: FormAction;
  links: { terms: boolean; privacy: boolean };
  /** Issue #41: values drawn into an idle form, such as the note a prospect site's "Claim it" link prefills. */
  initial?: IntakeValues;
  /** Issue #839: fields the visitor has edited since the last result; their old errors no longer show. */
  changed?: ReadonlySet<string> | undefined;
  /** The type of business and state picked since the last result, when they were changed. */
  picked?: PickedNow | undefined;
  /** Called for any input or change inside the form. */
  onFormChange?: FormEventHandler<HTMLFormElement>;
  /** The home hero's price line, under the heading. */
  priceLine?: string | undefined;
}

const FIELD_ID = (name: IntakeField) => `st-${name}`;
const ERROR_ID = (name: IntakeField) => `st-${name}-error`;
const HELP_ID = (name: IntakeField) => `st-${name}-help`;

function describedBy(name: IntakeField, hasHelp: boolean, error: string | undefined): string | undefined {
  const ids = [hasHelp ? HELP_ID(name) : null, error ? ERROR_ID(name) : null].filter(Boolean);
  return ids.length > 0 ? ids.join(" ") : undefined;
}

function FieldShell({
  name,
  label,
  help,
  error,
  wide = false,
  children,
}: {
  name: IntakeField;
  label: string;
  help?: string;
  error?: string;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={`np-field st-field${wide ? " st-wide" : ""}${error ? " st-has-error" : ""}`}>
      <label htmlFor={FIELD_ID(name)}>{label}</label>
      {help ? (
        <p className="np-help st-help" id={HELP_ID(name)}>
          {help}
        </p>
      ) : null}
      {children}
      {error ? (
        <p className="np-error st-error" id={ERROR_ID(name)}>
          {error}
        </p>
      ) : null}
    </div>
  );
}

function TextField({
  name,
  label,
  help,
  type = "text",
  autoComplete,
  inputMode,
  max,
  required = false,
  wide = false,
  values,
  errors,
}: {
  name: IntakeField;
  label: string;
  help?: string;
  /** No "url": the browser would refuse a bare yourbusiness.com, which the schema accepts. */
  type?: "text" | "email" | "tel";
  autoComplete?: string;
  inputMode?: "text" | "email" | "tel" | "url";
  max: number;
  required?: boolean;
  wide?: boolean;
  values: IntakeValues;
  errors: IntakeErrors;
}) {
  const error = errors[name];
  return (
    <FieldShell name={name} label={label} help={help} error={error} wide={wide}>
      <input
        id={FIELD_ID(name)}
        name={name}
        type={type}
        className="np-input"
        defaultValue={values[name] ?? ""}
        maxLength={max}
        required={required}
        autoComplete={autoComplete}
        inputMode={inputMode}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(name, Boolean(help), error)}
      />
    </FieldShell>
  );
}

function AreaField({
  name,
  label,
  help,
  max,
  rows,
  required = false,
  values,
  errors,
}: {
  name: IntakeField;
  label: string;
  help?: string;
  max: number;
  rows: number;
  required?: boolean;
  values: IntakeValues;
  errors: IntakeErrors;
}) {
  const error = errors[name];
  return (
    <FieldShell name={name} label={label} help={help} error={error} wide>
      <textarea
        id={FIELD_ID(name)}
        name={name}
        className="np-input st-area"
        rows={rows}
        defaultValue={values[name] ?? ""}
        maxLength={max}
        required={required}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(name, Boolean(help), error)}
      />
    </FieldShell>
  );
}

function CheckField({
  name,
  label,
  error,
  required = false,
  values,
  children,
}: {
  name: IntakeField;
  label: string;
  error?: string;
  required?: boolean;
  values: IntakeValues;
  children?: ReactNode;
}) {
  return (
    <div className={`st-check st-wide${error ? " st-has-error" : ""}`}>
      <input
        id={FIELD_ID(name)}
        name={name}
        type="checkbox"
        defaultChecked={values[name] === "on"}
        required={required}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? ERROR_ID(name) : undefined}
      />
      <label htmlFor={FIELD_ID(name)}>
        {label}
        {children}
      </label>
      {error ? (
        <p className="np-error st-error" id={ERROR_ID(name)}>
          {error}
        </p>
      ) : null}
    </div>
  );
}

function ErrorSummary({ errors }: { errors: IntakeErrors }) {
  const listed = INTAKE_FIELDS.filter((f) => errors[f]);
  if (listed.length === 0) return null;
  return (
    <div className="st-summary" role="alert" tabIndex={-1} id="st-summary">
      <p className="st-summary-head">{START_ERROR_SUMMARY(listed.length)}</p>
      <ul>
        {listed.map((f) => (
          <li key={f}>
            <a href={`#${FIELD_ID(f)}`}>{errors[f]}</a>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ConsentLinks({ links }: { links: StartFormViewProps["links"] }) {
  const terms = links.terms ? <a href="/terms">Terms</a> : <>Terms</>;
  const privacy = links.privacy ? <a href="/privacy">Privacy</a> : <>Privacy</>;
  return (
    <>
      {" "}
      See our {terms} and {privacy}.
    </>
  );
}

/**
 * True when a field was refused for being blank and the type of business or
 * state picked since then no longer asks for it. A typed value refused for another
 * reason (too long, a PO box) is refused whatever is picked, so it stays.
 */
function noLongerRequired(field: IntakeField, values: IntakeValues, picked: PickedNow): boolean {
  if (picked.trade === undefined && picked.state === undefined) return false;
  if (values[field]?.trim()) return false;
  const trade = INTAKE_TRADES.find((t) => t.id === (picked.trade ?? values.trade))?.id;
  const usState = picked.state ?? values.state;
  if (field === "hours" || field === "emergency") return !trade || !tradeNeedsHours(trade);
  if (field === "license") return !trade || !tradeNeedsLicense(trade, usState);
  if (field === "street") return !trade || !tradeNeedsStreet(trade, usState);
  return false;
}

/** The errors left once the fields the visitor has since edited, or no longer has to fill, are dropped. */
function remainingErrors(state: IntakeState, changed: ReadonlySet<string> | undefined, picked: PickedNow = {}): IntakeErrors {
  if (state.status !== "invalid") return {};
  if (!changed || changed.size === 0) return state.errors;
  const kept: IntakeErrors = {};
  for (const f of INTAKE_FIELDS) {
    const message = state.errors[f];
    // The description is asked for only while Other is picked. Changing the type of business
    // hides its box, so its error would link to nothing. Going back to Other shows both again.
    const settled = changed.has(f) || (f === "tradeDescription" && changed.has("trade") && picked.trade !== OTHER_TRADE.id) || noLongerRequired(f, state.values, picked);
    if (message && !settled) kept[f] = message;
  }
  return kept;
}

export function StartFormView({ state, action, links, initial = {}, changed, picked, onFormChange, priceLine }: StartFormViewProps) {
  const errors = remainingErrors(state, changed, picked);
  const values: IntakeValues =
    state.status === "invalid" || state.status === "limited" ? state.values : state.status === "unavailable" ? (state.values ?? initial) : initial;
  const common = { values, errors };

  return (
    <div className="st-body">
      <header className="st-intro">
        <p className="np-eyebrow">{START_EYEBROW}</p>
        <h1 className="st-title">{START_HEADING}</h1>
        {priceLine ? <p className="st-price">{priceLine}</p> : null}
        <p className="np-lead st-lead">{START_LEAD}</p>
      </header>

      {state.status === "limited" ? (
        <p className="st-summary st-banner" role="alert" id="st-notice" tabIndex={-1}>
          {START_LIMITED}
        </p>
      ) : null}
      {state.status === "unavailable" ? (
        <p className="st-summary st-banner" role="alert" id="st-notice" tabIndex={-1}>
          {START_UNAVAILABLE}
        </p>
      ) : null}
      <ErrorSummary errors={errors} />

      {/* A function action gets its method from React; a string action (tests, a plain post) needs one. */}
      <form className="st-form" action={action} method={typeof action === "string" ? "post" : undefined} onChange={onFormChange}>
        {/* The honeypot. Off screen, out of the tab order and the accessibility tree. */}
        <div className="st-hp" aria-hidden="true">
          <label htmlFor="st-hp">Leave this empty</label>
          <input id="st-hp" name={INTAKE_HONEYPOT} type="text" tabIndex={-1} autoComplete="off" defaultValue="" />
        </div>

        <fieldset className="st-group">
          <legend>{START_SECTIONS.business}</legend>
          <div className="st-grid">
            <TextField name="businessName" label={START_LABELS.businessName} help={START_HELP.businessName} autoComplete="organization" max={INTAKE_MAX.businessName} required {...common} />
            <FieldShell name="trade" label={START_LABELS.trade} error={errors.trade}>
              <select
                // A select only reads defaultValue when it mounts, so the key remounts it with the trade from the last post.
                key={values.trade ?? ""}
                id={FIELD_ID("trade")}
                name="trade"
                className="np-input st-select"
                defaultValue={values.trade ?? ""}
                required
                aria-invalid={errors.trade ? true : undefined}
                aria-describedby={describedBy("trade", false, errors.trade)}
              >
                <option value="" disabled>
                  {START_LABELS.tradePlaceholder}
                </option>
                {INTAKE_TRADES.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
                {/* Issue #240: any other local business. Ops reviews it by hand; it names no pack. */}
                <option value={OTHER_TRADE.id}>{OTHER_TRADE.label}</option>
              </select>
            </FieldShell>
            {/* Always in the markup, so the form works with JavaScript off. CSS hides it unless Other is picked (start-css.ts). */}
            <TextField
              name="tradeDescription"
              label={START_LABELS.tradeDescription}
              help={START_HELP.tradeDescription}
              max={INTAKE_MAX.tradeDescription}
              wide
              {...common}
            />
            <TextField name="website" label={START_LABELS.website} help={START_HELP.website} inputMode="url" autoComplete="url" max={INTAKE_MAX.website} wide {...common} />
          </div>
        </fieldset>

        <fieldset className="st-group">
          <legend>{START_SECTIONS.reach}</legend>
          <div className="st-grid">
            <TextField name="ownerName" label={START_LABELS.ownerName} autoComplete="name" max={INTAKE_MAX.ownerName} required {...common} />
            <TextField name="email" label={START_LABELS.email} help={START_HELP.email} type="email" inputMode="email" autoComplete="email" max={INTAKE_MAX.email} required {...common} />
            <TextField name="phone" label={START_LABELS.phone} help={START_HELP.phone} type="tel" inputMode="tel" autoComplete="tel" max={INTAKE_MAX.phone} required {...common} />
            <CheckField name="acceptsTexts" label={START_LABELS.acceptsTexts} values={values} />
          </div>
        </fieldset>

        <fieldset className="st-group">
          <legend>{START_SECTIONS.area}</legend>
          <div className="st-grid">
            <TextField name="city" label={START_LABELS.city} autoComplete="address-level2" max={INTAKE_MAX.city} required {...common} />
            <FieldShell name="state" label={START_LABELS.state} error={errors.state}>
              <select
                // Remounts with the state from the last post, as the trade select does.
                key={values.state ?? ""}
                id={FIELD_ID("state")}
                name="state"
                className="np-input st-select"
                defaultValue={values.state ?? ""}
                required
                autoComplete="address-level1"
                aria-invalid={errors.state ? true : undefined}
                aria-describedby={describedBy("state", false, errors.state)}
              >
                <option value="" disabled>
                  {START_LABELS.statePlaceholder}
                </option>
                {US_STATE_LIST.map((s) => (
                  <option key={s.code} value={s.code}>
                    {s.name}
                  </option>
                ))}
              </select>
            </FieldShell>
            <AreaField name="towns" label={START_LABELS.towns} help={START_HELP.towns} rows={4} max={INTAKE_MAX.towns * (INTAKE_MAX.town + 2)} {...common} />
          </div>
        </fieldset>

        <fieldset className="st-group">
          <legend>{START_SECTIONS.work}</legend>
          <div className="st-grid">
            <AreaField name="services" label={START_LABELS.services} help={START_HELP.services} rows={5} required max={INTAKE_MAX.services * (INTAKE_MAX.service + 2)} {...common} />
            <TextField name="hours" label={START_LABELS.hours} help={START_HELP.hours} max={INTAKE_MAX.hours} {...common} />
            <fieldset
              className={`st-radios${errors.emergency ? " st-has-error" : ""}`}
              // aria-invalid is not allowed on a plain group; a radiogroup may carry it.
              role="radiogroup"
              aria-invalid={errors.emergency ? true : undefined}
              aria-describedby={describedBy("emergency", true, errors.emergency)}
            >
              <legend>{START_LABELS.emergency}</legend>
              <p className="np-help st-help" id={HELP_ID("emergency")}>
                {START_HELP.emergency}
              </p>
              <div className="st-radio-row">
                <label className="st-radio">
                  <input id={FIELD_ID("emergency")} type="radio" name="emergency" value="yes" defaultChecked={values.emergency === "yes"} />
                  {START_LABELS.emergencyYes}
                </label>
                <label className="st-radio">
                  <input type="radio" name="emergency" value="no" defaultChecked={values.emergency === "no"} />
                  {START_LABELS.emergencyNo}
                </label>
              </div>
              {errors.emergency ? (
                <p className="np-error st-error" id={ERROR_ID("emergency")}>
                  {errors.emergency}
                </p>
              ) : null}
            </fieldset>
            <TextField name="license" label={START_LABELS.license} help={START_HELP.license} max={INTAKE_MAX.license} {...common} />
            <TextField name="street" label={START_LABELS.street} help={START_HELP.street} max={INTAKE_MAX.street} {...common} />
          </div>
        </fieldset>

        <fieldset className="st-group">
          <legend>{START_SECTIONS.extra}</legend>
          <div className="st-grid">
            <AreaField name="notes" label={START_LABELS.notes} help={START_HELP.notes} rows={4} max={INTAKE_MAX.notes} {...common} />
          </div>
        </fieldset>

        <div className="st-send">
          <CheckField name="consent" label={START_CONSENT} error={errors.consent} required values={values}>
            <ConsentLinks links={links} />
          </CheckField>
          <StartSubmit>{START_BUTTON}</StartSubmit>
          <p className="np-small st-fine">{START_BESIDE_BUTTON}</p>
        </div>
      </form>
    </div>
  );
}

export function StartSent() {
  return (
    <div className="st-body st-sent" role="status">
      <p className="np-eyebrow">{START_SENT_EYEBROW}</p>
      <h1 className="st-title">{START_SENT_HEADING}</h1>
      <p className="np-lead st-lead">{START_SENT_LEAD}</p>
      <ol className="st-steps">
        {START_SENT_STEPS.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      <p className="st-lead">{START_SENT_BUSINESS_DAYS}</p>
      <p className="st-lead">{START_SENT_NO_CHARGE}</p>
      <p>
        <a className="np-btn np-btn-ghost" href="/">
          {START_SENT_HOME}
        </a>
      </p>
    </div>
  );
}
