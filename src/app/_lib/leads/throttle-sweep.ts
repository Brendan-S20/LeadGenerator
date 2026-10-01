import { readdirSync, readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { selectDataBackend, storeDb } from "@/app/_lib/data-backend";
import { defaultThrottleDir } from "@/app/_lib/accounts/throttle";

/**
 * The throttle-row sweep owed since 0015 (compliance ll3b, P7b and "what this
 * adds to the lead switch-on list"). Throttle slots are rows of opaque keys
 * with an expiry (`accounts/throttle.ts`, magic_link_uses in postgres, files
 * in files mode); the lead form's visitor slots are derived from an HMAC of
 * the visitor's IP. Until now nothing deleted them. This deletes every slot at
 * or past its expiry, run by the daily cron (`/api/cron/leads-purge`).
 *
 * THE PERIOD, pinned by `throttle-sweep.test.ts`: a visitor slot expires at
 * the end of its one-hour window, and the sweep runs every 24 hours, so a code
 * lives at most 25 hours. The notice's `{days}` (P7b) is
 * LEAD_THROTTLE_CODE_RETENTION_DAYS, which must cover that.
 *
 *   JOIN POINT (OPEN): postgres. 0015 grants service_role only select and
 *   insert on magic_link_uses, and `Db.magicLinkUses` has no delete. The
 *   sweep needs (a) an additive migration granting delete on
 *   magic_link_uses to service_role (or a security-definer function that
 *   deletes only rows with expires_at at or before now), and (b)
 *   `Db.magicLinkUses.deleteExpired(now: string): Promise<number>`
 *   (integrations-engineer). Until both land, postgres reports `unavailable`,
 *   and the cron makes that a failure once LEAD_CAPTURE_LIVE is on. In
 *   postgres the same table holds used magic links; a link past its own
 *   expiry is refused before its row is read, so deleting expired rows
 *   changes no sign-in answer.
 */

export const THROTTLE_SWEEP_EVERY_HOURS = 24;
export const LEAD_THROTTLE_CODE_RETENTION_DAYS = 2;

export interface ThrottleSweepTable {
  /** Deletes every slot whose expiry is at or before `now`. Returns how many. */
  deleteExpired(now: Date): Promise<number>;
}

export type ThrottleSweepOutcome =
  | { readonly status: "swept"; readonly deleted: number }
  | { readonly status: "unavailable" }
  | { readonly status: "failed"; readonly error: string };

export async function runThrottleSweep(table: ThrottleSweepTable | null, now: Date): Promise<ThrottleSweepOutcome> {
  if (table === null) return { status: "unavailable" };
  try {
    return { status: "swept", deleted: await table.deleteExpired(now) };
  } catch (error) {
    return { status: "failed", error: error instanceof Error ? error.name : "unknown" };
  }
}

/** Files mode: each slot is `<hash>.json` holding `expiresAt`. Anything else in the directory is left alone. */
export function filesThrottleSweep(dirs: readonly string[]): ThrottleSweepTable {
  return {
    async deleteExpired(now) {
      let deleted = 0;
      for (const dir of dirs) {
        let names: string[];
        try {
          names = readdirSync(dir);
        } catch {
          continue;
        }
        for (const name of names) {
          if (!/^[0-9a-f]{64}\.json$/.test(name)) continue;
          const path = join(dir, name);
          let expiresAt: number;
          try {
            expiresAt = Date.parse((JSON.parse(readFileSync(path, "utf8")) as { expiresAt?: string }).expiresAt ?? "");
          } catch {
            continue;
          }
          if (Number.isFinite(expiresAt) && expiresAt <= now.getTime()) {
            unlinkSync(path);
            deleted += 1;
          }
        }
      }
      return deleted;
    },
  };
}

/** The sweep for this backend, or null when the backend cannot delete slots yet (the join point above). */
export function defaultThrottleSweep(): ThrottleSweepTable | null {
  try {
    if (selectDataBackend() === "files") return filesThrottleSweep([defaultThrottleDir()]);
    const table = (storeDb() as unknown as { magicLinkUses?: { deleteExpired?: (now: string) => Promise<number> } }).magicLinkUses;
    const del = table?.deleteExpired;
    if (typeof del !== "function") return null;
    return { deleteExpired: (now) => del.call(table, now.toISOString()) };
  } catch {
    return null;
  }
}
