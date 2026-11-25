"use server";

/**
 * Server Actions for the CONFIRM screen.
 *
 * Every Places call in this file is request scoped: it runs inside the
 * action invocation and its result is either returned to the caller (for the
 * search step, which never leaves the browser's memory for this page) or
 * consumed immediately to build an attestation (for the submit step) and then
 * discarded. Nothing here writes a suggestion to a cookie, a log, or the
 * confirmed-facts store. INV-21, ADR-0011.
 */

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ensureDevPlacesPortForConfirm } from "@/app/_lib/confirm/dev-bootstrap";
import {
  ADOPTED_PREFIX,
  ATTEST_INPUT,
  CONFIRM_FIELDS,
  PLACE_ID_INPUT,
  VALUE_PREFIX,
} from "@/app/_lib/confirm/fields";
import { confirmPlacesPort } from "@/app/_lib/confirm/places-port";
import { processConfirmSubmission, type RawFieldSubmission } from "@/app/_lib/confirm/record";
import { CONFIRM_SESSION_COOKIE, CONFIRM_SESSION_MAX_AGE_SECONDS, readPlaceIdFromCookie } from "@/app/_lib/confirm/session";
import { saveConfirmedRecord } from "@/app/_lib/confirm/store";

ensureDevPlacesPortForConfirm();

const MAX_SUGGESTIONS = 8;

/**
 * Escape hatch for Next's `typedRoutes`.
 *
 * These redirects target the public, pretty paths under `/confirm`, not the
 * file-system paths under `src/app/control/confirm/` that actually serve
 * them: `middleware.ts` rewrites every request on the control host to
 * `/control${pathname}`, so a redirect to `/control/confirm/...` would be
 * rewritten a second time to `/control/control/confirm/...` and 404. The
 * generated route types only know about file-system paths, so they flag the
 * correct, public target as unknown. This cast states that on purpose,
 * scoped to this one call site, rather than disabling `typedRoutes` for the
 * app.
 */
function publicPath(path: string): Parameters<typeof redirect>[0] {
  return path as Parameters<typeof redirect>[0];
}

/**
 * Live suggestions for the name-search step.
 *
 * Returns label and place id only. The caller (a client component) holds the
 * result in React state for the life of this page and nothing else; it is
 * never written to `localStorage`, `sessionStorage`, a cookie, or any other
 * store, and this function does not cache, memoize or log the response body.
 */
export async function searchPlacesAction(
  query: string,
): Promise<Array<{ placeId: string; label: string }>> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];
  const port = confirmPlacesPort();
  if (!port) return [];
  const results = await port.searchByName(trimmed);
  return results.slice(0, MAX_SUGGESTIONS).map((r) => ({ placeId: r.placeId, label: r.label }));
}

/**
 * Records the chosen place id (or "no selection") as the only value that
 * rides the session between the search step and the details step, then moves
 * on. A blank `placeId` field means "I don't see my business": the cookie is
 * cleared rather than set, so the details step renders with no suggestion.
 */
export async function selectPlaceAction(formData: FormData): Promise<void> {
  const placeId = String(formData.get(PLACE_ID_INPUT) ?? "").trim();
  const store = await cookies();
  if (placeId) {
    store.set({
      name: CONFIRM_SESSION_COOKIE,
      value: placeId,
      httpOnly: true,
      sameSite: "lax",
      path: "/confirm",
      maxAge: CONFIRM_SESSION_MAX_AGE_SECONDS,
    });
  } else {
    store.set({ name: CONFIRM_SESSION_COOKIE, value: "", path: "/confirm", maxAge: 0 });
  }
  redirect(publicPath("/confirm/details"));
}

/**
 * Validates and stores the confirmed-facts record. Re-fetches the suggestion
 * by id inside this request (never trusts anything but the place id that
 * crossed from the previous step) so the match comparison happens once,
 * against a live response, and the response itself is never written down.
 */
export async function submitConfirmationAction(formData: FormData): Promise<void> {
  const store = await cookies();
  const placeId = readPlaceIdFromCookie(store.get(CONFIRM_SESSION_COOKIE)?.value);
  const port = confirmPlacesPort();
  const suggestion = placeId && port ? await port.getById(placeId) : null;

  const fields: RawFieldSubmission[] = CONFIRM_FIELDS.map((f) => ({
    key: f.key,
    value: String(formData.get(`${VALUE_PREFIX}${f.key}`) ?? "").trim(),
    adopted: formData.get(`${ADOPTED_PREFIX}${f.key}`) === "1",
  }));

  const attested = formData.get(ATTEST_INPUT) === "on" || formData.get(ATTEST_INPUT) === "1";

  const result = await processConfirmSubmission({ placeId, attested, fields }, suggestion);
  if (!result.ok) {
    redirect(publicPath(`/confirm/details?error=${result.reason}`));
  }

  saveConfirmedRecord(result.record);
  // Issue #296: no record id in the URL. The receipt is public and shows no record.
  redirect(publicPath("/confirm/receipt"));
}
