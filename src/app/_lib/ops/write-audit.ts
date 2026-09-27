import { writeOpsAudit, type OpsAuditEntry } from "./accounts-db";

/**
 * The ops_audit step every console writer shares (INV-28 clause 5 amendment,
 * condition 2: every console write records one row naming the operator).
 *
 * WHY THIS EXISTS (sprint 2026-09-27-ff, a condition 2 fix). The writers used to
 * audit only on the happy path, so a write that was RECORDED (a review status
 * moved, a library row withdrawn, a served version superseded) and then hit a
 * later step that threw (the promote, a tenant-copy update, the fresh
 * generation) left no ops_audit row. The writers now audit the recorded write on
 * every path, with the thrown outcome in `detail`, and they use this module so
 * that:
 *
 *   1. `detail` names a thrown step by its error class (`thrownKind`), never by
 *      its message, which can carry a query, a path, a slug or an address; and
 *   2. an audit write that itself fails never masks or replaces the outcome the
 *      redirect reports. `recordOpsAudit` returns false instead of throwing, and
 *      `withAuditFlag` appends `audit=failed` to the redirect, so the operator
 *      still sees what happened to the site AND that the accountability row is
 *      missing. A server log line records the gap by action and error class.
 */

const LABEL = /^[A-Za-z][A-Za-z0-9_]{0,47}$/;

/**
 * A thrown value reduced to a label safe for `ops_audit.detail` and the server
 * log: the error's class name, plus a `kind` when the error carries a
 * well-formed one (`DbError` does: `DbError.refused`). Never the message,
 * never a stack, never a field that could hold customer data.
 */
export function thrownKind(err: unknown): string {
  if (!(err instanceof Error)) return "non_error";
  const name = LABEL.test(err.name) ? err.name : "Error";
  const kind = (err as { kind?: unknown }).kind;
  return typeof kind === "string" && LABEL.test(kind) ? `${name}.${kind}` : name;
}

/**
 * Writes one ops_audit row and reports whether it landed. Never throws: the
 * write it records has already happened, so a throw here could only hide that
 * write's outcome from the operator. A failure is logged by action and error
 * class and returned as false for `withAuditFlag`.
 */
export async function recordOpsAudit(
  entry: OpsAuditEntry,
  write: (entry: OpsAuditEntry) => Promise<void> = (e) => writeOpsAudit(e),
): Promise<boolean> {
  try {
    await write(entry);
    return true;
  } catch (err) {
    console.error(`[ops] ops_audit row not written for ${actionLabel(entry.action)}: ${thrownKind(err)}`);
    return false;
  }
}

/** The action label for the log line; the writers pass fixed literals, but the
 * log never echoes anything that is not label-shaped. */
function actionLabel(action: string): string {
  return /^[a-z_]{1,32}\.[a-z_]{1,32}$/.test(action) ? action : "an ops action";
}

/** A console redirect path, with `audit=failed` appended when the row did not land. */
export function withAuditFlag(path: string, audited: boolean): string {
  if (audited) return path;
  return `${path}${path.includes("?") ? "&" : "?"}audit=failed`;
}

/**
 * `target`, unchanged, except that `done` fires once a call to `method` has
 * resolved. This is how a writer learns that a recorded step inside a reused
 * store function landed (so a later throw can still be audited) without forking
 * that function. A Proxy rather than a spread, so a store built as a class keeps
 * its prototype methods and their `this`.
 */
export function afterResolve<T extends object>(target: T, method: keyof T & string, done: () => void): T {
  return new Proxy(target, {
    get(t, prop, receiver) {
      const value: unknown = Reflect.get(t, prop, receiver);
      if (typeof value !== "function") return value;
      const fn = value as (...args: unknown[]) => unknown;
      if (prop !== method) return fn.bind(t);
      return async (...args: unknown[]) => {
        const out = await fn.apply(t, args);
        done();
        return out;
      };
    },
  });
}
