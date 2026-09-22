import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { checkOperatorToken, OPS_COOKIE } from "./gate";

/**
 * The enforcement point. Every page and layout under `/control/ops` calls this
 * first, before it reads a single file.
 *
 * Every page, not only the layout: in the App Router a layout and its page
 * render concurrently, so a layout that refuses does not stop the page's data
 * loading from running. The refusal is what the visitor sees either way, but
 * "the visitor sees a 404" and "the server never read the prospect store" are
 * different guarantees and the second is the one worth having.
 *
 * `notFound()` rather than a 401, per ADR-0008's refusal posture and the note
 * in `gate.ts`. It throws, so callers write `await requireOperator()` and then
 * carry on as if access were certain.
 */
export async function requireOperator(): Promise<void> {
  const store = await cookies();
  const verdict = checkOperatorToken(store.get(OPS_COOKIE)?.value ?? null);
  if (!verdict.ok) notFound();
}
