/**
 * The claim gate's one refusal (security review 2026-09-28, H1; ADR-0008
 * decision 1): unknown slug, missing token, bad, expired or other-slug token
 * all render this, with status 404, and nothing on it depends on which. The
 * words are the page's own prior not-found copy, unchanged; the usual reader
 * is an owner with an old link.
 */
export default function ClaimNotFound() {
  return (
    <main className="claim np-container-narrow">
      <style>{`.claim{padding:40px 20px 96px}.claim h1{margin:6px 0 14px}`}</style>
      <p className="np-eyebrow">CustomerReady</p>
      <h1 className="np-h1">Not found here</h1>
      <p className="np-body">There is no site to claim at this link. Check the link, or ask us to resend it.</p>
    </main>
  );
}
