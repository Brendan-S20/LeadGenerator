/**
 * Where a visitor lands after `/confirm/details` (issue #296).
 *
 * Public, with no sign-in, so it takes no id and reads no store: there is no
 * record it could print, and every URL under `/confirm/receipt` draws the
 * same page. It says nothing about where the details are held, because the
 * confirm store is process memory only until Phase 2.
 */
export function ReceiptBody() {
  return (
    <main className="confirm-receipt np-container-narrow">
      <style>{CSS}</style>
      <p className="np-eyebrow">CustomerReady</p>
      <h1 className="np-h1">Thanks for confirming your details</h1>
      <p className="np-lead">
        For your privacy, this page does not show what you entered. To ask us to build your site,
        send us a request.
      </p>
      <p className="links">
        <a className="np-btn np-btn-primary" href="/start">
          Send a request
        </a>{" "}
        <a className="np-btn np-btn-ghost" href="/">
          Back to CustomerReady
        </a>
      </p>
    </main>
  );
}

const CSS = `
.confirm-receipt{padding:40px 20px 96px}
.confirm-receipt h1{margin:8px 0 8px}
.confirm-receipt .links{display:flex;flex-wrap:wrap;gap:12px;margin:24px 0 0}
`;
