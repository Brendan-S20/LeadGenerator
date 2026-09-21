"use client";

/**
 * The details step: the Google suggestion panel and our confirmation form,
 * as one Client Component.
 *
 * This is a Client Component, not a Server Component, for one reason: the
 * per-field "adopt" action has to copy a value the visitor can see into a
 * form field as something that visibly happens in front of them, a real
 * click that fills a real input. There is no way to do that from the server
 * without pre-filling the input from the server's own render, which is
 * exactly what this screen must never do (INV-21, ADR-0011, C4.2). A field
 * the visitor never adopts and never types stays empty and is never sent.
 *
 * `suggestion` arrives as a prop from the Server Component that fetched it
 * this request. Holding it in this component's state for the life of the
 * page is the same "live DOM of the page being viewed" allowance INV-21
 * grants the server side; nothing here persists it further.
 */

import { useState } from "react";
import {
  ADOPTABLE_KEYS,
  ADOPTED_PREFIX,
  ATTEST_INPUT,
  CONFIRM_FIELDS,
  PLACE_ID_INPUT,
  VALUE_PREFIX,
  type FactKey,
} from "@/app/_lib/confirm/fields";
import type { IdentitySuggestion } from "@/app/_lib/confirm/places-port";
import { submitConfirmationAction } from "./actions";

type Values = Partial<Record<FactKey, string>>;

export function ConfirmScreen({
  placeId,
  suggestion,
  errorReason,
}: {
  placeId: string | null;
  suggestion: IdentitySuggestion | null;
  errorReason?: string;
}) {
  // Every field starts empty. Nothing here reads `suggestion.fields[key]`
  // into this initial state; that is the pre-fill this screen must never do.
  const [values, setValues] = useState<Values>({});
  const [adopted, setAdopted] = useState<Partial<Record<FactKey, boolean>>>({});

  function onType(key: FactKey, next: string) {
    setValues((v) => ({ ...v, [key]: next }));
    // Typing after an adopt reverts provenance to typed: the durable value
    // now originates from a keystroke, not from the click that copied it.
    setAdopted((a) => ({ ...a, [key]: false }));
  }

  function onAdopt(key: FactKey, suggested: string) {
    setValues((v) => ({ ...v, [key]: suggested }));
    setAdopted((a) => ({ ...a, [key]: true }));
  }

  return (
    <div className="regions">
      {suggestion && <GooglePanel suggestion={suggestion} onAdopt={onAdopt} />}
      <form className="confirm-form" action={submitConfirmationAction}>
        <input type="hidden" name={PLACE_ID_INPUT} value={placeId ?? ""} />
        {errorReason && (
          <p role="alert" className="error">
            {errorMessage(errorReason)}
          </p>
        )}
        {CONFIRM_FIELDS.map((f) => (
          <div className="field" key={f.key}>
            <label htmlFor={`field-${f.key}`}>
              {f.label}
              {f.required ? <span aria-hidden="true"> *</span> : null}
            </label>
            {f.kind === "textarea" ? (
              <textarea
                id={`field-${f.key}`}
                name={`${VALUE_PREFIX}${f.key}`}
                value={values[f.key] ?? ""}
                onChange={(e) => onType(f.key, e.target.value)}
              />
            ) : (
              <input
                id={`field-${f.key}`}
                type="text"
                name={`${VALUE_PREFIX}${f.key}`}
                value={values[f.key] ?? ""}
                onChange={(e) => onType(f.key, e.target.value)}
              />
            )}
            <input type="hidden" name={`${ADOPTED_PREFIX}${f.key}`} value={adopted[f.key] ? "1" : "0"} />
          </div>
        ))}
        <label className="attest">
          <input type="checkbox" name={ATTEST_INPUT} value="1" required />
          {/* Pending compliance-officer review of the exact wording. */}
          I confirm these details are correct for my business.
        </label>
        <button type="submit">Confirm and continue</button>
      </form>
    </div>
  );
}

function GooglePanel({
  suggestion,
  onAdopt,
}: {
  suggestion: IdentitySuggestion;
  onAdopt: (key: FactKey, suggested: string) => void;
}) {
  // Only displayName and phone are ever adoptable: the adapter returns one
  // combined address line, not separate street/city/region/postalCode
  // fields, and address stays typed-only in v1 regardless. ADOPTABLE_KEYS
  // already reflects that, so this list is never wider than what the
  // adapter can actually supply.
  const shown = ADOPTABLE_KEYS.filter((key) => suggestion.fields[key]);
  return (
    <aside className="google-panel" aria-label="Suggested from Google Maps">
      <GoogleAttribution attribution={suggestion.attribution} />
      <p className="suggestion-label">{suggestion.label}</p>
      <ul>
        {shown.map((key) => {
          const value = suggestion.fields[key] as string;
          return (
            <li key={key}>
              <span className="suggested-value">{value}</span>
              <button type="button" onClick={() => onAdopt(key, value)}>
                Use this
              </button>
            </li>
          );
        })}
      </ul>
      {suggestion.addressLine && (
        <p className="address-reference">
          Listed address, for reference only: {suggestion.addressLine}
        </p>
      )}
      {/* No map anywhere on or near this screen. Service Specific Terms 14.1
          permits Places content with no map at all, and INV-21 requires it. */}
    </aside>
  );
}

/**
 * External spec, not design-system: do not restyle the Google Maps mark to
 * match a theme.
 *
 * Rendered only when `attribution.requiredMark === "Google Maps"`, which the
 * adapter sets only for real Places data. Text, font, size and color are
 * fixed by the Places attribution requirements (INV-21): exactly "Google
 * Maps" (not "Powered by Google"), Roboto, 12 to 16sp, colored white,
 * `#1F1F1F` or `#5E5E5E`, with no capitalization change and no wrapping, and
 * `translate="no"` so a page translator never rewrites the mark.
 *
 * The fake adapter used in development and tests sets `requiredMark` to
 * `null` and supplies `sampleDataNotice` instead; rendering the Google mark
 * over sample data would be a false attribution, a different and worse
 * problem than the one this component exists to solve, so this branch never
 * substitutes one for the other.
 */
function GoogleAttribution({
  attribution,
}: {
  attribution: IdentitySuggestion["attribution"];
}) {
  if (attribution.requiredMark === "Google Maps") {
    return (
      <span
        className="google-attribution"
        translate="no"
        style={{
          fontFamily: "Roboto, Arial, sans-serif",
          fontSize: "14px",
          color: "#5E5E5E",
          textTransform: "none",
          whiteSpace: "nowrap",
          display: "inline-block",
        }}
      >
        Google Maps
      </span>
    );
  }
  return <p className="sample-data-notice">{attribution.sampleDataNotice}</p>;
}

function errorMessage(reason: string): string {
  switch (reason) {
    case "not_attested":
      return "Check the confirmation box before continuing.";
    case "no_values":
      return "Enter or adopt at least one detail before continuing.";
    case "missing_required":
      return "Your business name and address are required.";
    default:
      return "Something did not go through. Try again.";
  }
}
