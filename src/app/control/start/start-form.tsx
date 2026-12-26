"use client";

/**
 * Why this is a Client Component: `useActionState` is how a server action
 * hands its result (field errors and the typed values) back to the page.
 * It works with JavaScript off: the form posts, the action runs, and the
 * server renders this same component with the returned state. That holds only
 * while `useActionState` gets the server action itself. Wrapped in a client
 * function, React serves an `action` that posts nowhere (issue #297), so
 * what the browser adds goes in through `START_MARKS_SCRIPT` instead.
 *
 * The action arrives as a prop from the server page, so this module imports
 * no server code (ADR-0017: no client module reaches providers/db).
 */

import { useActionState, useEffect, useLayoutEffect, useRef, useState, type ChangeEvent } from "react";
import { FunnelMark } from "@/app/_components/site-analytics";
import type { IntakeState } from "@/app/_lib/intake/submit";
import { claimRequestNote } from "./claim-request";
import { StartFormView, type PickedNow, type StartFormViewProps } from "./start-form-view";

const IDLE: IntakeState = { status: "idle" };

/**
 * Issue #577: after a refused post the form re-renders in
 * place, and its notice sits above the fields. A visitor who pressed the
 * button at the bottom of the form stayed there, thousands of pixels from the
 * only sentence saying what went wrong. This names the element to bring into
 * view: the error summary, or the notice for a busy or unavailable form. Idle
 * and received answer nothing, so a fresh page never moves.
 */
export function noticeToFocus(status: IntakeState["status"]): string | null {
  if (status === "invalid") return "#st-summary";
  if (status === "limited" || status === "unavailable") return "#st-notice";
  return null;
}

/**
 * A link to a place on this page (the skip link, an error summary link) makes a
 * history entry with no router state, and Next ignores Back onto such an entry:
 * after sending the form, Back changed the address and left "received" on
 * screen. This copies the page's router state onto each of those entries.
 *
 * Firefox makes the entry for a second tap on the same link without a
 * `hashchange`, and makes it a moment after the click, so a tap on an in-page
 * link is re-checked a few times as that entry lands. Enter on a link is a
 * click too.
 */
function keepRouterState(): () => void {
  let last: unknown = window.history.state;
  const keep = () => {
    if (window.history.state === null) window.history.replaceState(last, "", window.location.href);
    else last = window.history.state;
  };
  keep();
  let timers: ReturnType<typeof setTimeout>[] = [];
  const stop = () => {
    for (const t of timers) clearTimeout(t);
    timers = [];
  };
  const afterTap = (e: MouseEvent) => {
    if (!(e.target instanceof Element) || !e.target.closest('a[href^="#"]')) return;
    stop();
    timers = [0, 50, 150, 400].map((ms) => setTimeout(keep, ms));
  };
  window.addEventListener("hashchange", keep);
  document.addEventListener("click", afterTap);
  return () => {
    stop();
    window.removeEventListener("hashchange", keep);
    document.removeEventListener("click", afterTap);
  };
}

export function StartForm({
  action,
  links,
  initial,
  priceLine,
}: {
  action: (prev: IntakeState, form: FormData) => Promise<IntakeState>;
  links: StartFormViewProps["links"];
  initial?: StartFormViewProps["initial"];
  priceLine?: StartFormViewProps["priceLine"];
}) {
  const [state, formAction] = useActionState(action, IDLE);
  const shown = useRef<IntakeState | null>(null);
  // Issue #839: fields edited since the last server result. Keyed to that
  // result, so a new one starts empty without an effect. React state, never DOM
  // edits, so a later refusal marks the field again.
  const [edited, setEdited] = useState<{ result: IntakeState; names: ReadonlySet<string>; picked: PickedNow }>({ result: state, names: new Set(), picked: {} });
  const changed = edited.result === state ? edited.names : undefined;
  const picked = edited.result === state ? edited.picked : undefined;
  const noteEdit = (e: ChangeEvent<HTMLFormElement>) => {
    const { name, value } = e.target as { name?: unknown; value?: unknown };
    if (typeof name !== "string" || name === "") return;
    setEdited((prev) => {
      const had = prev.result === state ? prev : { names: new Set<string>(), picked: {} };
      // These two decide which other fields are required, so their value counts, not only that they changed.
      const picks = (name === "trade" || name === "state") && typeof value === "string";
      if (had.names.has(name) && !picks) return prev;
      return { result: state, names: new Set(had.names).add(name), picked: picks ? { ...had.picked, [name]: value } : had.picked };
    });
  };
  // Issue #936: a layout effect runs in the same step that shows the form. A plain
  // effect runs a moment later, and a tap in between made an entry it could not repair.
  useLayoutEffect(keepRouterState, []);
  useEffect(() => {
    if (shown.current === state) return;
    shown.current = state;
    const target = noticeToFocus(state.status);
    const el = target ? document.querySelector<HTMLElement>(target) : null;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.scrollIntoView({ block: "start", behavior: "auto" });
  }, [state]);
  // Funnel attribution rides with the post, so the server counts
  // `intake_submitted` only for a request it actually stored (it reconciles
  // with trade_intake_requests). `START_MARKS_SCRIPT` adds it.
  // Issue #41 / #274: a prospect site's "Claim it" link (`?site=<slug>`) prefills
  // the note. The page is static and cannot read the query, so the browser does,
  // after hydration, and only into an empty note. `claimRequestNote` accepts a
  // plain slug and nothing else, and the value is set as text, never as markup.
  useEffect(() => {
    const note = claimRequestNote(new URLSearchParams(window.location.search).get("site") ?? undefined);
    const field = document.querySelector<HTMLTextAreaElement>('textarea[name="notes"]');
    if (note && field && field.value === "") field.value = note;
  }, []);
  return (
    <>
      <FunnelMark event="start_view" />
      <StartFormView state={state} action={formAction} links={links} changed={changed} picked={picked} onFormChange={noteEdit} priceLine={priceLine} {...(initial ? { initial } : {})} />
    </>
  );
}
