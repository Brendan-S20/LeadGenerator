import { cookies } from "next/headers";
import { ensureDevPlacesPortForConfirm } from "@/app/_lib/confirm/dev-bootstrap";
import { confirmPlacesPort } from "@/app/_lib/confirm/places-port";
import { CONFIRM_SESSION_COOKIE, readPlaceIdFromCookie } from "@/app/_lib/confirm/session";
import { ConfirmScreen } from "../confirm-screen";

ensureDevPlacesPortForConfirm();

/**
 * CONFIRM, step 2: the Google suggestion panel and the confirmation form.
 *
 * Only the `place_id` crossed from the previous step, carried in a
 * short-lived cookie. This request re-fetches the suggestion by id, renders
 * it, and holds nothing beyond the response object that lives for this one
 * render. INV-21: "Across steps of a wizard the session carries the place_id
 * only and the next step re-fetches."
 */
export default async function ConfirmDetails({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;
  const store = await cookies();
  const placeId = readPlaceIdFromCookie(store.get(CONFIRM_SESSION_COOKIE)?.value);

  const port = confirmPlacesPort();
  const suggestion = placeId && port ? await port.getById(placeId) : null;

  return (
    <main className="confirm-details np-container">
      <style>{CSS}</style>
      <p className="np-eyebrow">CustomerReady</p>
      <h1 className="np-h1">Confirm your business details</h1>
      <p className="np-lead">
        Type your details, or use the suggestion on the left where one is shown. Nothing is
        pre-filled: every value on this page comes from you.
      </p>
      <ConfirmScreen placeId={placeId} suggestion={suggestion} errorReason={error} />
    </main>
  );
}

// Comments about the rules below live here, outside the string: the string is sent to the browser as page HTML.
// Two visually distinct regions, apart from each other with a border and a
// background difference. This is a compliance layout constraint (INV-21's
// attribution and content-mixing rules), not a design choice, so it stays
// even if a theme pass touches everything else on this route.
const CSS = `
.confirm-details{padding:40px 20px 96px}
.confirm-details h1{margin:8px 0 8px}

.regions{display:grid;gap:24px;margin-top:24px}
@media (min-width:760px){.regions{grid-template-columns:300px 1fr}}

.google-panel{border:1px solid #dadce0;background:#f8f9fa;border-radius:var(--np-radius-m);padding:18px}
.google-attribution{margin-bottom:10px}
.suggestion-label{font-weight:700;margin:0 0 12px}
.google-panel ul{list-style:none;margin:0;padding:0;display:grid;gap:10px}
.google-panel li{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:14px}
.suggested-value{color:#3c4043}
.google-panel button{font-size:13px;padding:7px 12px;border:1.5px solid #dadce0;border-radius:var(--np-radius-s);background:#fff;font-weight:600}

.confirm-form{border:1.5px solid var(--np-line);border-radius:var(--np-radius-l);padding:20px;background:var(--np-surface)}
.confirm-form .field{margin-bottom:16px}
.confirm-form label{display:block;font-weight:700;margin-bottom:6px;font-size:14px}
.confirm-form input[type=text],.confirm-form textarea{width:100%;font-size:16px;padding:11px 13px;
  border:1.5px solid var(--np-line);border-radius:var(--np-radius-s);background:var(--np-surface);color:var(--np-ink)}
.confirm-form textarea{min-height:90px}
.confirm-form .attest{display:flex;align-items:flex-start;gap:8px;font-weight:400;font-size:14px;margin:20px 0}
.confirm-form button[type=submit]{padding:14px 22px;border:1.5px solid var(--np-accent);border-radius:var(--np-radius-m);
  background:var(--np-accent);color:var(--np-accent-ink);font-size:16px;font-weight:700}
.error{color:var(--np-danger);font-weight:600}
`;
