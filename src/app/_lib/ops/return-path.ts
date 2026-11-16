/**
 * Issue #195: where a signed-out operator goes after signing in.
 *
 * A signed-out GET of an ops page answers a sign-in screen whose link carries
 * the page asked for (`/ops/enter?next=/ops/...`), the form carries it on in a
 * hidden field, and a successful sign-in 303s there instead of to `/ops`.
 *
 * The value is a redirect target taken from a request, so it is the classic
 * open redirect. It is never trusted: every reader passes it through
 * `safeOpsReturnPath`, which answers a same-origin `/ops` path or null, and a
 * null means "go to `/ops`". The value is a page path, never a credential
 * (INV-28 clause 1 as amended 2026-11-16): nothing about sign-in rides in it.
 *
 * This module imports nothing and reads no URL off a request. It is in the
 * INV-28 (e) scan's file set, so it stays that way.
 */

/** The query parameter `/ops/enter` reads on GET, and the form field it posts. */
export const OPS_RETURN_PARAM = "next";

/**
 * The request header the middleware sets on a GET or HEAD of a control-host
 * `/ops` path: the browser path and query the visitor asked for. Set or
 * deleted on every `/ops` request, so a client cannot supply its own; absent
 * on any other method, which is what keeps a signed-out POST on today's 404.
 */
export const OPS_RETURN_HEADER = "x-cr-ops-return";

/** Longer than any real ops path with its filters; a longer value is not one. */
export const OPS_RETURN_MAX_LENGTH = 512;

/** Where a sign-in goes with no usable return path. */
export const OPS_HOME = "/ops";

/**
 * Paths a sign-in never returns to: the form itself (a loop) and sign-out (a
 * sign-in that immediately signs out). Compared on the path, any case.
 */
const NEVER_RETURN: readonly string[] = ["/ops/enter", "/ops/sign-out"];

/** One path segment: letters, digits and the unreserved marks. No `%`, so no encoded slash, backslash or dot. */
const SEGMENT = /^[A-Za-z0-9._~-]+$/;

/** A query: `key=value` pairs of unreserved characters, `+` and percent escapes. */
const QUERY = /^[A-Za-z0-9._~\-=&+%]*$/;

/**
 * The value as a same-origin `/ops` path (with its query, if any), or null.
 *
 * Accepted: `/ops`, `/ops/`, `/ops/a/b`, `/ops/a?x=1`. Refused, among others:
 * anything not a string; an absolute URL (`https://evil.example/ops`); a
 * scheme-relative one (`//evil.example`); a backslash in any spelling
 * (`/ops\\evil`, `/\\evil`); any control character or space; a fragment; a
 * path that only starts with the letters (`/opsx`); empty, `.` or `..`
 * segments (`/ops//x`, `/ops/../account`); any percent escape in the path
 * (`/ops/%2e%2e/account`, `/ops%2f..`); a malformed escape in the query;
 * the sign-in form and sign-out; and anything over 512 characters.
 */
export function safeOpsReturnPath(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  if (raw.length === 0 || raw.length > OPS_RETURN_MAX_LENGTH) return null;
  // Control characters, space, DEL, backslash and fragment, before any parse.
  if (/[\u0000- \u007f\\#]/.test(raw)) return null;

  const q = raw.indexOf("?");
  const path = q === -1 ? raw : raw.slice(0, q);
  const query = q === -1 ? "" : raw.slice(q + 1);

  if (path !== OPS_HOME && !path.startsWith(`${OPS_HOME}/`)) return null;
  const segments = path.slice(1).split("/");
  // A trailing slash leaves one empty last segment; that alone is allowed.
  const last = segments.length - 1;
  for (let i = 0; i < segments.length; i += 1) {
    const s = segments[i] as string;
    if (s.length === 0 && i === last && i > 0) continue;
    if (!SEGMENT.test(s) || s === "." || s === "..") return null;
  }
  if (q !== -1 && !QUERY.test(query)) return null;
  if (q !== -1) {
    try {
      decodeURIComponent(query.replace(/\+/g, " "));
    } catch {
      return null;
    }
  }

  const bare = path.toLowerCase().replace(/\/$/, "");
  if (NEVER_RETURN.includes(bare)) return null;

  // Belt and braces: resolved against a placeholder origin, the value must
  // stay on that origin and keep exactly the path it was written with.
  let resolved: URL;
  try {
    resolved = new URL(raw, "https://ops-return.invalid");
  } catch {
    return null;
  }
  if (resolved.origin !== "https://ops-return.invalid" || resolved.pathname !== path) return null;

  return raw;
}

/** The sign-in link for a sign-in screen: `/ops/enter`, carrying the return path when it is safe. */
export function opsEnterHref(returnPath: string | null): string {
  const safe = safeOpsReturnPath(returnPath);
  if (safe === null || safe === OPS_HOME) return "/ops/enter";
  return `/ops/enter?${OPS_RETURN_PARAM}=${encodeURIComponent(safe)}`;
}
