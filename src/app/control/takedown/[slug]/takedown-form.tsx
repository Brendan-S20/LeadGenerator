"use client";

/**
 * Why this is a Client Component: `useActionState` hands the action's result
 * (field errors) back to the page, as /start's form does. With JavaScript off
 * the form still posts and the server renders the returned state. The action
 * arrives as a prop, so this module imports no server code.
 */

import { useActionState, useEffect, useRef } from "react";
import type { TakedownState } from "./actions";
import { TAKEDOWN_COPY } from "./copy";

const IDLE: TakedownState = { status: "idle" };

export function TakedownForm({ action, honeypot }: { action: (prev: TakedownState, form: FormData) => Promise<TakedownState>; honeypot: string }) {
  const [state, formAction] = useActionState(action, IDLE);
  // Issue #819: the notice sits above the form and the visitor is at the button below it, so on a
  // phone a refusal was off screen. Bring it into view and focus it, as /start does. Idle draws none.
  const notice = useRef<HTMLElement | null>(null);
  const showNotice = (el: HTMLElement | null) => void (notice.current = el);
  useEffect(() => {
    notice.current?.focus({ preventScroll: true });
    notice.current?.scrollIntoView({ block: "start", behavior: "auto" });
  }, [state]);
  const errors = state.status === "invalid" ? state.errors : [];
  // Issue #817: React resets the fields to their defaults after the action, so the last post is the default.
  const values = state.status === "idle" ? undefined : state.values;
  const has = (f: (typeof errors)[number]) => errors.includes(f);
  const c = TAKEDOWN_COPY;
  return (
    <>
      {state.status === "limited" ? (
        <p className="st-summary st-banner" role="alert" tabIndex={-1} ref={showNotice}>
          {c.limited}
        </p>
      ) : null}
      {state.status === "failed" ? (
        <p className="st-summary st-banner" role="alert" tabIndex={-1} ref={showNotice}>
          {c.failed}
        </p>
      ) : null}
      {errors.length > 0 ? (
        <div className="st-summary" role="alert" tabIndex={-1} ref={showNotice}>
          <ul>
            {errors.map((e) => (
              <li key={e}>
                <a href={`#td-${e}`}>{c.errors[e]}</a>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <form className="st-form" action={formAction}>
        <div className="st-hp" aria-hidden="true">
          <label htmlFor="td-hp">Leave this empty</label>
          <input id="td-hp" name={honeypot} type="text" tabIndex={-1} autoComplete="off" defaultValue="" />
        </div>
        <fieldset className="st-group">
          <legend>{c.legend}</legend>
          <div className="st-grid">
            <div className={`np-field st-field${has("name") ? " st-has-error" : ""}`}>
              <label htmlFor="td-name">
                {c.name}
              </label>
              <input id="td-name" name="name" className="np-input" autoComplete="name" maxLength={120} defaultValue={values?.name ?? ""} required aria-invalid={has("name") || undefined} />
            </div>
            <div className={`np-field st-field${has("email") ? " st-has-error" : ""}`}>
              <label htmlFor="td-email">
                {c.email}
              </label>
              <p className="np-help st-help" id="td-email-help">
                {c.emailHelp}
              </p>
              <input
                id="td-email"
                name="email"
                type="email"
                inputMode="email"
                className="np-input"
                autoComplete="email"
                maxLength={320}
                defaultValue={values?.email ?? ""}
                required
                aria-describedby="td-email-help"
                aria-invalid={has("email") || undefined}
              />
            </div>
            <fieldset className={`st-radios st-wide${has("relationship") ? " st-has-error" : ""}`} id="td-relationship">
              <legend>{c.relationship}</legend>
              <div className="st-radio-row">
                {(Object.keys(c.relationships) as Array<keyof typeof c.relationships>).map((k) => (
                  <label key={k} className="st-radio">
                    <input type="radio" name="relationship" value={k} defaultChecked={k === values?.relationship} required />
                    {c.relationships[k]}
                  </label>
                ))}
              </div>
            </fieldset>
            <fieldset className={`st-radios st-wide${has("scope") ? " st-has-error" : ""}`} id="td-scope">
              <legend>{c.scope}</legend>
              <div className="st-radio-row">
                {(Object.keys(c.scopes) as Array<keyof typeof c.scopes>).map((k) => (
                  <label key={k} className="st-radio">
                    <input type="radio" name="scope" value={k} defaultChecked={k === (values?.scope ?? "site")} />
                    {c.scopes[k]}
                  </label>
                ))}
              </div>
            </fieldset>
            <div className={`np-field st-field st-wide${has("target") ? " st-has-error" : ""}`}>
              <label htmlFor="td-target">
                {c.target}
              </label>
              <input id="td-target" name="target" className="np-input" maxLength={500} defaultValue={values?.target ?? ""} autoComplete="off" aria-invalid={has("target") || undefined} />
            </div>
            <div className={`np-field st-field st-wide${has("message") ? " st-has-error" : ""}`}>
              <label htmlFor="td-message">
                {c.message}
              </label>
              <textarea id="td-message" name="message" className="np-input st-area" maxLength={1000} defaultValue={values?.message ?? ""} aria-invalid={has("message") || undefined} />
            </div>
          </div>
        </fieldset>
        <div className="st-send">
          <button type="submit" className="np-btn np-btn-primary np-btn-l st-submit">
            {c.submit}
          </button>
        </div>
      </form>
    </>
  );
}
