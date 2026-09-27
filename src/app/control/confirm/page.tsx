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
    <main className="confirm-start np-container-narrow">
      <style>{CSS}</style>
      <p className="np-eyebrow">CustomerReady</p>
      <h1 className="np-h1">Let&apos;s find your business</h1>
      <p className="np-lead">
        Search for your business, or skip ahead and enter everything yourself. Either way, nothing
        is saved until you confirm it on the next page.
      </p>
      <NameSearch />
    </main>
  );
}

const CSS = `
.confirm-start{padding:40px 20px 72px}
.confirm-start h1{margin:8px 0 8px}
.name-search{margin-top:24px}
.name-search label{display:block;font-weight:700;font-size:14px;margin-bottom:6px}
.name-search input[type=text]{width:100%;font-size:16px;padding:12px 14px;border:1.5px solid var(--np-line);
  border-radius:var(--np-radius-s);background:var(--np-surface);color:var(--np-ink)}
.suggestions{list-style:none;margin:10px 0 0;padding:0;display:grid;gap:8px}
.suggestions form{margin:0}
.suggestions button{width:100%;text-align:left;padding:12px 14px;border:1.5px solid var(--np-line);
  border-radius:var(--np-radius-s);background:var(--np-surface);font-size:15px;color:var(--np-ink)}
.skip-form{margin-top:16px}
.skip{background:none;border:0;padding:0;color:var(--np-accent);text-decoration:underline;font-size:14px;font-weight:600}
.hint{color:var(--np-ink-muted);font-size:13px;margin:8px 0 0}
`;
