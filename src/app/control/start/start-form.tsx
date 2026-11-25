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

import { useActionState, useEffect } from "react";
import { FunnelMark } from "@/app/_components/site-analytics";
import type { IntakeState } from "@/app/_lib/intake/submit";
import { claimRequestNote } from "./claim-request";
import { StartFormView, type StartFormViewProps } from "./start-form-view";

const IDLE: IntakeState = { status: "idle" };

export function StartForm({
  action,
  links,
  initial,
}: {
  action: (prev: IntakeState, form: FormData) => Promise<IntakeState>;
  links: StartFormViewProps["links"];
  initial?: StartFormViewProps["initial"];
}) {
  const [state, formAction] = useActionState(action, IDLE);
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
      <StartFormView state={state} action={formAction} links={links} {...(initial ? { initial } : {})} />
    </>
  );
}
