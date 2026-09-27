import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { selectDataBackend, storeDb, type DataBackend } from "@/app/_lib/data-backend";
import { defaultAccountsRoot } from "./store";

/**
 * Single use for magic links (INV-28 ruling 2026-09-27, "The magic link made
 * single use in wave 2"). The token itself stays stateless (`magic-link.ts`):
 * its MAC proves who it is for and until when. What makes it work once is a
 * record written the first time it signs someone in, keyed by the SHA-256 of
 * the token, never the token: a record of use must not itself be a credential.
 * The verify route writes the record before it creates a session, and a
 * token whose record already exists signs nobody in.
 *
 * The write is the check. Both backends do one atomic insert-if-absent and
 * report whether this call inserted, so two clicks racing on the same link
 * cannot both win:
 *   - files: one file per used token under the accounts root, created with
 *     the exclusive flag (`wx`, O_CREAT|O_EXCL), so the second create fails
 *     with EEXIST. Node only, one machine, like every files store.
 *   - postgres: the `magic_link_uses` table (migration 0015, service role
 *     only, NOT YET APPLIED), through the db provider's `magicLinkUses.consume`
 *     (an insert with on-conflict-do-nothing that reports whether it
 *     inserted). That provider method does not exist yet: it is the
 *     integrations-engineer's to add in `src/lib/providers/db/`, with the
 *     shape `MagicLinkUsesTable` below. Until both land, postgres mode FAILS
 *     CLOSED: every sign-in refuses `single_use_unavailable`. A link that
 *     works twice is the failure this file exists to end, so it does not
 *     fall back to the replayable behavior.
 */

/** Read once, at module load, like every store module (ADR-0017). */
const BACKEND = selectDataBackend();

/** The db provider method this file needs, for the integrations-engineer to add to `Db` as `magicLinkUses`. */
export interface MagicLinkUsesTable {
  /**
   * Inserts `(token_hash, expires_at)` into `magic_link_uses`, on conflict do
   * nothing. Resolves true when this call inserted the row (first use), false
   * when the hash was already there (a second use). `tokenHash` is 64
   * lowercase hex characters; `expiresAt` is an ISO 8601 string.
   */
  consume(tokenHash: string, expiresAt: string): Promise<boolean>;
}

export interface MagicLinkUseStore {
  /** True on the first use of this token hash, false on any later one. */
  consume(tokenHash: string, expiresAt: Date): Promise<boolean>;
}

export type MagicLinkUseVerdict = { ok: true } | { ok: false; reason: "used" | "single_use_unavailable" };

/** The record key: SHA-256 of the whole token string, hex. */
export function magicLinkTokenHash(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function defaultUsedLinksDir(): string {
  return join(defaultAccountsRoot().accountsRoot, "used-links");
}

export function filesMagicLinkUseStore(dir: string = defaultUsedLinksDir()): MagicLinkUseStore {
  return {
    async consume(tokenHash, expiresAt) {
      mkdirSync(dir, { recursive: true });
      try {
        writeFileSync(join(dir, `${tokenHash}.json`), JSON.stringify({ usedAt: new Date().toISOString(), expiresAt: expiresAt.toISOString() }) + "\n", {
          encoding: "utf8",
          flag: "wx",
        });
        return true;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "EEXIST") return false;
        throw err;
      }
    },
  };
}

/** The postgres store, or null while the db provider has no `magicLinkUses` (the fail-closed case above). */
export function postgresMagicLinkUseStore(db: object = storeDb()): MagicLinkUseStore | null {
  const table = (db as { magicLinkUses?: Partial<MagicLinkUsesTable> }).magicLinkUses;
  if (!table || typeof table.consume !== "function") return null;
  const consume = table.consume.bind(table);
  return {
    async consume(tokenHash, expiresAt) {
      return consume(tokenHash, expiresAt.toISOString());
    },
  };
}

export function magicLinkUseStoreFor(backend: DataBackend = BACKEND): MagicLinkUseStore | null {
  return backend === "files" ? filesMagicLinkUseStore() : postgresMagicLinkUseStore();
}

/**
 * Records this token's use. `{ ok: true }` exactly once per token; every later
 * call is `used`. With no store for this backend, `single_use_unavailable`.
 * A store that throws propagates: the caller signs nobody in.
 */
export async function consumeMagicLink(
  token: string,
  expiresAt: Date,
  store: MagicLinkUseStore | null = magicLinkUseStoreFor(),
): Promise<MagicLinkUseVerdict> {
  if (!store) return { ok: false, reason: "single_use_unavailable" };
  const first = await store.consume(magicLinkTokenHash(token), expiresAt);
  return first ? { ok: true } : { ok: false, reason: "used" };
}
