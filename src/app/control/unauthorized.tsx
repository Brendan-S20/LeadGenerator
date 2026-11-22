import { OpsSignInLink } from "./_components/ops-sign-in-link";
import { OPS_CSS } from "./ops/_components/ops-surface";

/**
 * The operator console's sign-in screen (issue #195, Brendan 2026-11-16:
 * "show a sign-in link instead of a 404").
 *
 * Rendered with a 401 when `requireOperator` calls `unauthorized()`, which it
 * does only for a signed-out GET or HEAD of an `/ops` page (see
 * `src/app/_lib/ops/require-operator.ts`). Nothing else under `/control`
 * calls `unauthorized()`, and the INV-28 scan pins that. It sits at the
 * `/control` segment, not under `ops/`, because the refusal is thrown by the
 * ops layout itself, and a segment's own boundary does not catch its layout.
 *
 * It holds one heading, one line and one link to `/ops/enter`, carrying the
 * page asked for as `?next=` (`opsEnterHref`, same-origin `/ops` paths only),
 * added in the browser by `./_components/ops-sign-in-link` so this screen reads
 * no request data (issue #274: it sits in every `/control` page's tree).
 * No ops data, no tenant names, no counts, and it imports nothing that reads
 * a store. noindex rides as a robots meta here and as `X-Robots-Tag` from the
 * middleware on every `/ops` response.
 */
export default function OpsSignInScreen() {
  return (
    <>
      <title>CustomerReady back house</title>
      <meta name="robots" content="noindex, nofollow" />
      <meta name="referrer" content="no-referrer" />
      <style>{OPS_CSS}</style>
      <main className="ops ops-enter">
        <div className="ops-head">
          <h1>Back house</h1>
        </div>
        <p className="ops-note">You are signed out. Sign in to open this page.</p>
        <OpsSignInLink />
      </main>
    </>
  );
}
