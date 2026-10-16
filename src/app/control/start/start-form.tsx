"use client";

/**
 * Why this is a Client Component: `useActionState` is how a server action
 * hands its result (field errors and the typed values) back to the page.
 * It still works with JavaScript off: the form posts, the action runs, and
 * the server renders this same component with the returned state. Nothing
 * here adds behavior beyond that.
 */

import { useActionState } from "react";
import { INTAKE_IDLE } from "@/app/_lib/intake/submit";
import { submitStartAction } from "./actions";
import { StartFormView, type StartFormViewProps } from "./start-form-view";

export function StartForm({ links }: { links: StartFormViewProps["links"] }) {
  const [state, formAction] = useActionState(submitStartAction, INTAKE_IDLE);
  return <StartFormView state={state} action={formAction} links={links} />;
}
