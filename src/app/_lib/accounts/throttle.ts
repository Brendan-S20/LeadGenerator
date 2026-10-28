import { createHash } from "node:crypto";
import { join } from "node:path";
import { selectDataBackend, type DataBackend } from "@/app/_lib/data-backend";
import { filesMagicLinkUseStore, postgresMagicLinkUseStore, type MagicLinkUseStore } from "./magic-link-use";
import { defaultAccountsRoot } from "./store";

/**
 * A fixed-window throttle on the one atomic primitive both backends already
 * have: insert-if-absent (`MagicLinkUseStore.consume`, the magic_link_uses
 * table in postgres, O_EXCL files in files mode). Security review 2026-09-28,
 * H1 and L1.
 *
 * A key gets `limit` slots per window. Taking a slot is one consume of
 * `sha256("throttle.v1:<key>:<window>:<i>")` for i = 0..limit-1, stopping at
 * the first that inserts. When all `limit` already exist, the key is spent
 * for the window. The primary key decides every race, so two instances
 * cannot both take the last slot, and no read-then-write window exists.
 *
 * Why the magic_link_uses table and not a new one: it is the existing
 * service-role-only, insert-and-select-only store of opaque sha256 keys with
 * an expiry, which is exactly what a throttle slot is. The namespaced
 * preimage ("throttle.v1:...") cannot collide with a token's hash, and the
 * rows carry `expires_at` at the window's end, so the future sweep 0015
 * indexes for (rows past expiry) ages these out with the used links. No
 * migration. Until that sweep exists the table grows by at most one row per
 * allowed request, the same growth rate the used-link rows already have.
 *
 * Fails closed: a backend with no store (postgres with a `Db` lacking
 * `magicLinkUses`) throttles everything, the same posture as single use.
 */

const BACKEND = selectDataBackend();

export interface ThrottleRule {
  /** Namespaced key, e.g. `magic-link:slug:<slug>`. Hashed, never stored in the clear. */
  readonly key: string;
  readonly limit: number;
  readonly windowSeconds: number;
}

/**
 * A spent verdict says when the window turns over (issue #103), so a form can
 * say "try again in about N minutes" instead of failing silently. Optional so
 * a hand-built verdict (a test's, a caller's own) need not invent one.
 */
export type ThrottleVerdict = { ok: true } | { ok: false; reason: "rate_limited"; retryAfterSeconds?: number };

/** Files mode: `NORTHLIGHT_THROTTLE_DIR`, else `throttle/` under the accounts root. */
export function defaultThrottleDir(): string {
  return process.env.NORTHLIGHT_THROTTLE_DIR ?? join(defaultAccountsRoot().accountsRoot, "throttle");
}

export function throttleStoreFor(backend: DataBackend = BACKEND): MagicLinkUseStore | null {
  return backend === "files" ? filesMagicLinkUseStore(defaultThrottleDir()) : postgresMagicLinkUseStore();
}

function slotHash(key: string, window: number, slot: number): string {
  return createHash("sha256").update(`throttle.v1:${key}:${window}:${slot}`, "utf8").digest("hex");
}

/** Takes one slot for `rule.key` in the current window, or reports it spent. */
export async function takeSlot(
  rule: ThrottleRule,
  opts: { now?: Date; store?: MagicLinkUseStore | null } = {},
): Promise<ThrottleVerdict> {
  const store = opts.store === undefined ? throttleStoreFor() : opts.store;
  const nowMs = (opts.now ?? new Date()).getTime();
  const windowMs = rule.windowSeconds * 1000;
  const window = Math.floor(nowMs / windowMs);
  const windowEnd = new Date((window + 1) * windowMs);
  const spent = { ok: false, reason: "rate_limited", retryAfterSeconds: Math.max(1, Math.ceil((windowEnd.getTime() - nowMs) / 1000)) } as const;
  if (!store) return spent;
  for (let slot = 0; slot < rule.limit; slot += 1) {
    if (await store.consume(slotHash(rule.key, window, slot), windowEnd)) return { ok: true };
  }
  return spent;
}

/**
 * Takes a slot under every rule, in order, and stops at the first spent one.
 * A request that passes the first rule and fails the second has still used
 * the first one's slot, which is the conservative direction for a throttle.
 */
export async function takeSlots(
  rules: readonly ThrottleRule[],
  opts: { now?: Date; store?: MagicLinkUseStore | null } = {},
): Promise<ThrottleVerdict> {
  for (const rule of rules) {
    const verdict = await takeSlot(rule, opts);
    if (!verdict.ok) return verdict;
  }
  return { ok: true };
}
