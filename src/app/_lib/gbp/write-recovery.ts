import { ConsentError, withConsent, type ConsentStore } from "@/lib/consent";
import { showsOnProfile } from "@/lib/providers/gbp";
import type { GbpProvider } from "@/lib/providers/types";
import { gbpOn } from "@/app/_lib/test-site/switch";
import { PROFILE_SYNC_ACTION, type GbpConnection, type GbpStore } from "./store";
import { consentStoreOf, queueUnrecordedNotice, type UnrecordedWrite } from "./sync";
import type { ProfileWriteAttempt, ProfileWriteAttemptStore } from "./write-attempts";

/**
 * Issue #64: what an open profile write (`./write-attempts.ts`) turns into.
 * Google is only read, never written, and only while the `profile_info` grant
 * and a connection to that location are live. A write is never sent again from
 * here: anything unclear is reported to ops, who settle it with
 * `npm run profile-writes` (`./ops-settle-writes.ts`).
 */

/** A write younger than this may still be in flight. */
export const WRITE_SETTLE_AFTER_MS = 10 * 60_000;
/** How long a change that does not show on Google is still looked for. */
export const WRITE_RECHECK_MS = 24 * 3_600_000;
/** The age at which the daily job removes a record: 29 days, so none is kept past 30. */
export const WRITE_RETENTION_MS = 29 * 24 * 3_600_000;

export interface WriteRecoveryDeps {
  readonly enabled?: boolean;
  readonly store: GbpStore;
  readonly attempts: ProfileWriteAttemptStore;
  /** Built only when a profile has to be read. */
  readonly gbp: () => GbpProvider;
  readonly now?: () => Date;
  /** False when the notice was not queued. `sentAt` says an earlier copy of it already went out. */
  readonly queueNotice?: (notice: UnrecordedWrite) => Promise<boolean | { readonly sentAt: Date | null }>;
  readonly alert?: (line: Record<string, string>) => void;
}

export interface WriteRecoveryResult {
  /** Logged and its notice queued. */
  readonly recorded: number;
  /** Removed: it never showed on Google, or the record ran out. Ops was told. */
  readonly dropped: number;
  /** Still open and not known either way. Ops was told. */
  readonly unclear: number;
}

/** The connection a read may go through now, or null: disconnected or `profile_info` withdrawn. */
async function readable(store: GbpStore, a: ProfileWriteAttempt): Promise<GbpConnection | null> {
  if (!(await store.activeGrant(a.tenantSlug, "profile_info"))) return null;
  const live = await store.liveConnectionForLocation(a.locationId);
  return live && live.tenantSlug === a.tenantSlug ? live : null;
}

/** The log row of this write, if the sender got that far. */
export async function loggedRow(a: ProfileWriteAttempt, store: GbpStore) {
  const since = Date.parse(a.attemptedAt);
  const found = (await store.actions(a.tenantSlug)).find((r) => r.action === PROFILE_SYNC_ACTION && r.target === `locations/${a.locationId}` && r.performedAt.getTime() >= since);
  return found ?? null;
}

/** Writes the log row against the grant in force at the send, not whichever is live now. */
async function log(a: ProfileWriteAttempt, store: GbpStore): Promise<string> {
  const at = new Date(a.attemptedAt);
  const own = consentStoreOf(store, () => at);
  const then: ConsentStore = {
    liveGrant: async (tenantId, cls) => ({ id: a.grantId, tenantId, class: cls, grantedAt: at, revokedAt: null }),
    recordAction: (row) => own.recordAction(row),
  };
  // `attemptId` marks a row logged here: its notice is keyed by the attempt, and `stamp.ts` finds the row by it.
  const payload = () => ({ changes: a.changes.map((c) => ({ field: c.field, after: c.after })), attemptId: a.attemptId });
  await withConsent(then, { tenantId: a.tenantSlug, class: "profile_info", action: PROFILE_SYNC_ACTION, target: `locations/${a.locationId}`, payload }, async () => {});
  return own.lastId()!;
}

/**
 * Logs a write that happened and queues its notice. A row the sender logged
 * keeps its own notice key; a row logged here shares the key of the notice the
 * sender queued for a lost row, so the owner is told at most once. When that
 * notice already went, the row is stamped now. The caller removes the record.
 */
export async function recordProfileWrite(a: ProfileWriteAttempt, deps: Pick<WriteRecoveryDeps, "store" | "queueNotice">): Promise<void> {
  const existing = await loggedRow(a, deps.store);
  const loggedHere = !existing || (existing.payload as { attemptId?: string } | null)?.attemptId === a.attemptId;
  const rowId = existing?.id ?? (await log(a, deps.store));
  const queued = await (deps.queueNotice ?? queueUnrecordedNotice)({
    slug: a.tenantSlug,
    key: loggedHere ? `unrecorded:${a.attemptId}` : rowId,
    changes: a.changes,
    at: new Date(a.attemptedAt),
  });
  if (!queued) throw new Error("the change notice was not queued");
  if (typeof queued === "object" && queued.sentAt) await deps.store.markNotified(a.tenantSlug, rowId, queued.sentAt);
}

export async function settleProfileWrites(deps: WriteRecoveryDeps): Promise<WriteRecoveryResult> {
  const now = (deps.now ?? (() => new Date()))().getTime();
  const alert = deps.alert ?? ((line: Record<string, string>) => console.error(JSON.stringify(line)));
  const out = { recorded: 0, dropped: 0, unclear: 0 };
  for (const a of await deps.attempts.all()) {
    const age = now - Date.parse(a.attemptedAt);
    if (age < WRITE_SETTLE_AFTER_MS) continue;
    const tell = (event: string) => alert({ event, tenant: a.tenantSlug, connection: a.connectionId, attempt: a.attemptId });
    // The limit holds whatever a step below does: an old record blocks writes to its location and the tenant's deletion.
    const expired = age >= WRITE_RETENTION_MS;
    let happened = Boolean(a.confirmedAt);
    let noticed = false;
    const settle = async () => {
      happened = true;
      await recordProfileWrite(a, deps);
      noticed = true;
      await deps.attempts.close(a.tenantSlug, a.attemptId);
      out.recorded++;
    };
    try {
      if (happened || (await loggedRow(a, deps.store))) {
        await settle();
        continue;
      }
      let shown: boolean[] | null = null;
      const connection = (deps.enabled ?? gbpOn(a.tenantSlug)) ? await readable(deps.store, a) : null;
      if (connection) {
        const location = await deps.gbp().getLocation(connection.ref, { beforeSend: async () => (await readable(deps.store, a)) !== null });
        shown = a.changes.map((c) => showsOnProfile(c.field, c.after, location));
      }
      if (shown && shown.every(Boolean)) {
        await settle();
        continue;
      }
      if (!expired) {
        if (shown && !shown.some(Boolean) && age >= WRITE_RECHECK_MS) {
          tell("gbp.profile_sync.attempt_not_found");
          await deps.attempts.close(a.tenantSlug, a.attemptId);
          out.dropped++;
        } else {
          tell("gbp.profile_sync.write_unclear");
          out.unclear++;
        }
        continue;
      }
    } catch (error) {
      tell(error instanceof ConsentError ? "gbp.profile_sync.attempt_no_consent" : "gbp.profile_sync.attempt_not_settled");
      if (!expired) {
        out.unclear++;
        continue;
      }
    }
    try {
      // A write known to have happened is going without the owner's notice: a person has to tell them.
      tell(happened && !noticed ? "gbp.profile_sync.expired_without_notice" : "gbp.profile_sync.attempt_expired");
      await deps.attempts.close(a.tenantSlug, a.attemptId);
      out.dropped++;
    } catch {
      tell("gbp.profile_sync.attempt_not_settled");
      out.unclear++;
    }
  }
  return out;
}
