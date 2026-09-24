import { cookies } from "next/headers";
import { ACCOUNT_SESSION_COOKIE, readSession, type AccountSession } from "./session";

/**
 * The one place `/account` and its server actions read the signed-in
 * session from the request's cookies. Kept separate from `session.ts` so
 * that module stays framework free and unit testable with a plain
 * `StoreRoot`, the same split `confirm/session.ts` (pure) has from
 * `confirm/actions.ts` (the `cookies()` reads).
 */
export async function currentSession(): Promise<AccountSession | null> {
  const store = await cookies();
  const id = store.get(ACCOUNT_SESSION_COOKIE)?.value;
  if (!id) return null;
  return await readSession(id);
}
