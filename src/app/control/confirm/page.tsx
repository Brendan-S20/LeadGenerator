import { ensureDevPlacesPortForConfirm } from "@/app/_lib/confirm/dev-bootstrap";
import { NameSearch } from "./name-search";

ensureDevPlacesPortForConfirm();

/**
 * CONFIRM, step 1: find the business.
 *
 * Server Component by default; the only client-side piece is `NameSearch`,
 * which needs live, debounced suggestions as the visitor types. Nothing on
 * this page reads or displays a suggestion's fields, only its label and
 * place id, and neither is written anywhere but the response and the DOM of
 * this page. ADR-0011, INV-21.
 */
export default function ConfirmStart() {
  return (
    <main className="confirm-start">
      <style>{CSS}</style>
      <h1>Let&apos;s find your business</h1>
      <p>
        Search for your business, or skip ahead and enter everything yourself. Either way, nothing
        is saved until you confirm it on the next page.
      </p>
      <NameSearch />
    </main>
  );
}

const CSS = `
:root{color-scheme:light dark}
*{box-sizing:border-box}
.confirm-start{font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;
  max-width:560px;margin:0 auto;padding:32px 20px 72px;color:#14201b}
h1{font-size:26px;margin:0 0 10px;letter-spacing:-.02em}
.name-search{margin-top:20px}
label{display:block;font-weight:600;margin-bottom:6px}
input[type=text]{width:100%;font-size:16px;padding:12px;border:1px solid #cfd6d2;border-radius:8px}
.suggestions{list-style:none;margin:10px 0 0;padding:0;display:grid;gap:8px}
.suggestions form{margin:0}
.suggestions button{width:100%;text-align:left;padding:12px;border:1px solid #cfd6d2;border-radius:8px;background:#fff;font-size:15px}
.skip-form{margin-top:14px}
.skip{background:none;border:0;padding:0;color:#136a4e;text-decoration:underline;font-size:14px}
.hint{color:#576460;font-size:13px;margin:8px 0 0}
@media (prefers-color-scheme:dark){
  .confirm-start{color:#f2f4f3;background:#14201b}
  input[type=text],.suggestions button{background:#1c2723;color:#f2f4f3;border-color:#2c3a34}
}
`;
