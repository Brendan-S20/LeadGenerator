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
    <main className="confirm-details">
      <style>{CSS}</style>
      <h1>Confirm your business details</h1>
      <p>
        Type your details, or use the suggestion on the left where one is shown. Nothing is
        pre-filled: every value on this page comes from you.
      </p>
      <ConfirmScreen placeId={placeId} suggestion={suggestion} errorReason={error} />
    </main>
  );
}

const CSS = `
:root{color-scheme:light dark}
*{box-sizing:border-box}
.confirm-details{font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;
  max-width:880px;margin:0 auto;padding:32px 20px 96px;color:#14201b}
h1{font-size:26px;margin:0 0 10px;letter-spacing:-.02em}

/* Two visually distinct regions, apart from each other with a border and a
   background difference. This is a compliance layout constraint (INV-21's
   attribution and content-mixing rules), not a design choice, so it stays
   even if a theme pass touches everything else on this route. */
.regions{display:grid;gap:24px;margin-top:20px}
@media (min-width:760px){.regions{grid-template-columns:280px 1fr}}

.google-panel{border:1px solid #dadce0;background:#f8f9fa;border-radius:10px;padding:16px}
.google-attribution{margin-bottom:10px}
.suggestion-label{font-weight:600;margin:0 0 10px}
.google-panel ul{list-style:none;margin:0;padding:0;display:grid;gap:8px}
.google-panel li{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:14px}
.suggested-value{color:#3c4043}
.google-panel button{font-size:13px;padding:6px 10px;border:1px solid #cfd6d2;border-radius:6px;background:#fff}

.confirm-form{border:1px solid #e2e7e4;border-radius:10px;padding:16px;background:#fff}
.confirm-form .field{margin-bottom:14px}
.confirm-form label{display:block;font-weight:600;margin-bottom:6px;font-size:14px}
.confirm-form input[type=text],.confirm-form textarea{width:100%;font-size:16px;padding:10px;border:1px solid #cfd6d2;border-radius:8px}
.confirm-form textarea{min-height:90px}
.confirm-form .attest{display:flex;align-items:flex-start;gap:8px;font-weight:400;font-size:14px;margin:18px 0}
.confirm-form button[type=submit]{padding:14px 20px;border:0;border-radius:10px;background:#136a4e;color:#fff;font-size:16px;font-weight:700}
.error{color:#9b2c2c;font-weight:600}

@media (prefers-color-scheme:dark){
  .confirm-details{color:#f2f4f3;background:#14201b}
  .google-panel{background:#20302a;border-color:#2c3a34}
  .confirm-form{background:#1c2723;border-color:#2c3a34}
  .confirm-form input[type=text],.confirm-form textarea{background:#14201b;color:#f2f4f3;border-color:#2c3a34}
  .suggested-value{color:#c9d1cd}
}
`;
