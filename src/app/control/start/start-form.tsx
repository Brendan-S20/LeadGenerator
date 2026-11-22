"use client";

/**
 * Why this is a Client Component: `useActionState` is how a server action
 * hands its result (field errors and the typed values) back to the page.
 * It still works with JavaScript off: the form posts, the action runs, and
 * the server renders this same component with the returned state. Nothing
 * here adds behavior beyond that.
 *
 * The action arrives as a prop from the server page, so this module imports
 * no server code (ADR-0017: no client module reaches providers/db).
 */

import { useActionState, useEffect } from "react";
import { ATTR_CAMPAIGN_FIELD, ATTR_SOURCE_FIELD, INTERNAL_FIELD } from "@/app/_lib/analytics/funnel";
import { FunnelMark, isInternalBrowser, readAttribution } from "@/app/_components/site-analytics";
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
  // Funnel attribution rides with the post, so the server counts
  // `intake_submitted` only for a request it actually stored (it reconciles
  // with trade_intake_requests). No personal field is read here.
  const attributed = (prev: IntakeState, form: FormData) => {
    const attr = readAttribution();
    form.set(ATTR_CAMPAIGN_FIELD, attr.campaign);
    form.set(ATTR_SOURCE_FIELD, attr.source);
    if (isInternalBrowser()) form.set(INTERNAL_FIELD, "1");
    return action(prev, form);
  };
  const [state, formAction] = useActionState(attributed, IDLE);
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
