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

import { useActionState } from "react";
import type { IntakeState } from "@/app/_lib/intake/submit";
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
  return <StartFormView state={state} action={formAction} links={links} {...(initial ? { initial } : {})} />;
}
