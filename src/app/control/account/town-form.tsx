"use client";

/**
 * Why this is a Client Component: `useActionState` hands a refusal back to the
 * form with the owner's words still in it, and marks the buttons busy while
 * the save runs.
 */

import { useActionState, type ReactElement } from "react";
import {
  TOWN_ATTEST_LINE,
  TOWN_HELP,
  TOWN_LABELS,
  TOWN_MAX,
  TOWN_NO_PHOTO_LINE,
  TOWN_REMOVED_LINE,
  TOWN_SAVED_LINE,
  type TownFormState,
  type TownPhotoOption,
  type TownValues,
} from "@/app/_lib/accounts/town-evidence-copy";

export type TownAction = (previous: TownFormState, formData: FormData) => Promise<TownFormState>;

const IDLE: TownFormState = { kind: "idle" };

export function TownForm({
  town,
  id,
  saved,
  action,
  photos = [],
}: {
  town: string;
  id: string;
  /** The entry on record, or null. */
  saved: TownValues | null;
  action: TownAction;
  photos?: readonly TownPhotoOption[];
}): ReactElement {
  const [state, formAction, pending] = useActionState(action, IDLE);
  const values = (state.kind === "error" ? state.values : undefined) ?? (state.kind === "removed" ? null : saved);
  const bad = state.kind === "error" ? state.field : undefined;
  const area = (name: "job" | "detail" | "review", rows: number) => (
    <div className="np-field">
      <label htmlFor={`${id}-${name}`}>{TOWN_LABELS[name]}</label>
      <textarea
        id={`${id}-${name}`}
        name={name}
        className="np-input town-area"
        rows={rows}
        maxLength={TOWN_MAX[name]}
        defaultValue={values?.[name] ?? ""}
        aria-invalid={bad === name || undefined}
        aria-describedby={`${id}-${name}-help`}
        required
      />
      <p className="np-help" id={`${id}-${name}-help`}>
        {TOWN_HELP[name]}
      </p>
    </div>
  );
  return (
    <form action={formAction} className="town-form">
      <input type="hidden" name="town" value={town} />
      {area("job", 3)}
      {area("detail", 3)}
      {area("review", 3)}
      <div className="np-field">
        <label htmlFor={`${id}-author`}>{TOWN_LABELS.author}</label>
        <input
          id={`${id}-author`}
          name="author"
          type="text"
          className="np-input"
          autoComplete="off"
          maxLength={TOWN_MAX.author}
          defaultValue={values?.author ?? ""}
          aria-invalid={bad === "author" || undefined}
          aria-describedby={`${id}-author-help`}
          required
        />
        <p className="np-help" id={`${id}-author-help`}>
          {TOWN_HELP.author}
        </p>
      </div>
      <div className="np-field">
        <label htmlFor={`${id}-rating`}>{TOWN_LABELS.rating}</label>
        {/* Keyed on the value: React keeps a select's first default across a re-render. */}
        <select
          key={values?.rating ?? ""}
          id={`${id}-rating`}
          name="rating"
          className="np-input"
          defaultValue={values?.rating ?? ""}
          aria-invalid={bad === "rating" || undefined}
          required
        >
          <option value="">Pick one</option>
          {[5, 4, 3, 2, 1].map((n) => (
            <option key={n} value={String(n)}>
              {n} {n === 1 ? "star" : "stars"}
            </option>
          ))}
        </select>
      </div>
      {photos.length > 0 ? (
        <fieldset className="np-field" key={values?.photo ?? ""} aria-describedby={`${id}-photo-help`}>
          <legend>{TOWN_LABELS.photo}</legend>
          <p className="np-help" id={`${id}-photo-help`}>
            {TOWN_HELP.photo}
          </p>
          <div className="town-photos">
            <label>
              <input type="radio" name="photo" value="" defaultChecked={!values?.photo} />
              {TOWN_NO_PHOTO_LINE}
            </label>
            {photos.map((p) => (
              <label key={p.mediaId}>
                <input type="radio" name="photo" value={p.mediaId} defaultChecked={values?.photo === p.mediaId} aria-invalid={bad === "photo" || undefined} />
                {/* eslint-disable-next-line @next/next/no-img-element -- the owner's own thumbnail route, already sized */}
                <img src={`/account/gallery-photo/${p.mediaId}`} alt={p.alt} width={160} height={120} loading="lazy" />
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}
      <label className="town-attest">
        <input type="checkbox" name="attest" aria-invalid={bad === "attest" || undefined} required />
        <span>{TOWN_ATTEST_LINE}</span>
      </label>
      {state.kind === "error" ? (
        <p className="np-error" role="alert">
          {state.message}
        </p>
      ) : null}
      {state.kind === "saved" || state.kind === "removed" ? (
        <p className="town-notice" role="status">
          {state.kind === "saved" ? TOWN_SAVED_LINE : TOWN_REMOVED_LINE}
        </p>
      ) : null}
      <div className="town-buttons">
        <button type="submit" name="intent" value="save" className="np-btn np-btn-primary" disabled={pending}>
          {pending ? "Saving" : `Save ${town}`}
        </button>
        {saved ? (
          <button type="submit" name="intent" value="remove" className="np-btn np-btn-ghost" disabled={pending} formNoValidate>
            Remove
          </button>
        ) : null}
      </div>
    </form>
  );
}
