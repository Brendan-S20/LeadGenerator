import { attemptsOf, type SyncDeps } from "./sync";
import { WRITE_SETTLE_AFTER_MS } from "./write-recovery";
import type { ProfileWriteAttemptStore } from "./write-attempts";

/**
 * What an open write record means for the owner's screen. `checking`: a record
 * is open, so no approve button. `unconfirmed`: Google has not accepted the
 * write and the send is over, so the approved message is true. The send is
 * over once the record is `WRITE_SETTLE_AFTER_MS` old, or when the owner is
 * back from their own approval whose answer was lost. A record that cannot be
 * read is neither.
 */
export interface OpenRecordFlags {
  readonly checking?: true;
  readonly unconfirmed?: true;
}

type RecordDeps = Pick<SyncDeps, "attempts" | "store">;

export async function openRecordFlags(deps: RecordDeps, tenantSlug: string, locationId: string, opts: { readonly lostAnswer?: boolean; readonly now?: () => Date } = {}): Promise<OpenRecordFlags> {
  try {
    const record = await attemptsOf(deps).read(tenantSlug, locationId);
    if (!record) return {};
    if (record.confirmedAt) return { checking: true };
    const age = (opts.now?.() ?? new Date()).getTime() - Date.parse(record.attemptedAt);
    return opts.lostAnswer || age >= WRITE_SETTLE_AFTER_MS ? { checking: true, unconfirmed: true } : { checking: true };
  } catch {
    return {};
  }
}

/**
 * The record store for one approval, noting whether that approval opened a
 * record itself. A throw after it did, with the record still open, is a lost
 * answer; a throw while someone else's send holds the location is not.
 */
export function ownSend(deps: RecordDeps): { readonly attempts: ProfileWriteAttemptStore; lostAnswer(tenantSlug: string): Promise<boolean> } {
  const inner = () => attemptsOf(deps);
  let location: string | null = null;
  return {
    attempts: {
      check: (slug, locationId) => inner().check(slug, locationId),
      read: (slug, locationId) => inner().read(slug, locationId),
      open: async (attempt) => {
        const opened = await inner().open(attempt);
        if (opened) location = attempt.locationId;
        return opened;
      },
      confirm: (slug, attemptId, at) => inner().confirm(slug, attemptId, at),
      close: (slug, attemptId) => inner().close(slug, attemptId),
      all: () => inner().all(),
      tableExists: () => inner().tableExists(),
    },
    async lostAnswer(slug) {
      if (location === null) return false;
      return (await openRecordFlags(deps, slug, location)).checking === true;
    },
  };
}
