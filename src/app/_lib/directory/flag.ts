/**
 * Issue #125, ADR-0048: the pro directory at `/pros`, `/pros/<trade>`,
 * `/pros/<trade>/<city>`, `/pros/b/<slug>` and the consumer pages under
 * `/pros/me`. While false every directory route answers 404 on every host,
 * nothing on the control host links to it, and the owner's opt-in section in
 * /account does not render. Turning it on is a reviewed commit that cites
 * Brendan's visual Ready and the legal review of the directory terms and
 * review policy (`docs/legal/directory-terms.md` still carries placeholders).
 *
 * Attach `DIRECTORY_DOMAIN` to the deployment BEFORE turning this on: while
 * true, `/pros` on the control domain redirects there.
 *
 * Here, not in `launch-flags`, so the Edge middleware can read it without that
 * module's imports. This module imports nothing. `launch-flags` re-exports it.
 */
export const DIRECTORY_LIVE = false as boolean;

/**
 * While false, every directory page serves `noindex, nofollow`. Brendan
 * approves indexing separately from going live, in its own commit, the way
 * `PUBLIC_SITES_INDEXABLE` works. Indexing needs both flags.
 */
export const DIRECTORY_INDEXABLE = false as boolean;
