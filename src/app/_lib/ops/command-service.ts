import { listSubscriptions } from "./subscriptions";
import { commandServiceStore } from "@/app/_lib/command-service/store";
import { DEFAULT_NAMED_CONTACT } from "@/app/_lib/command-service/contact";
import { refreshQueue, type RefreshQueueRow } from "@/app/_lib/command-service/refresh";
import type { CallBookingRow, CallSlotRow, CommandServiceTable, LandingPageRow } from "@/lib/providers/db";

/**
 * Issue #70: what /ops/command shows. Read only; the writes are
 * `./command-service-write.ts`. Bookings are listed from 30 days back, so a
 * call that just happened or was just canceled stays in view.
 */

export interface OpsCommandView {
  readonly queue: readonly RefreshQueueRow[];
  readonly commandSlugs: readonly string[];
  readonly slots: readonly CallSlotRow[];
  readonly bookings: readonly CallBookingRow[];
  readonly contacts: ReadonlyArray<{ readonly slug: string; readonly email: string; readonly isDefault: boolean }>;
  readonly landings: readonly LandingPageRow[];
}

const DAY_MS = 24 * 60 * 60 * 1000;

export async function loadOpsCommandView(table: CommandServiceTable = commandServiceStore(), now: Date = new Date()): Promise<OpsCommandView> {
  const [subs, refreshes, slots, bookings, overrides, landings] = await Promise.all([
    listSubscriptions(),
    table.listForOpsRefreshes(),
    table.listForOpsSlots(now),
    table.listForOpsBookings(new Date(now.getTime() - 30 * DAY_MS)),
    table.listForOpsContacts(),
    table.listForOpsLandingPages(),
  ]);
  const queue = refreshQueue(subs, refreshes, now);
  const commandSlugs = queue.map((r) => r.slug).sort();
  const overrideOf = new Map(overrides.map((o) => [o.slug, o.email]));
  const contacts = commandSlugs.map((slug) => ({ slug, email: overrideOf.get(slug) ?? DEFAULT_NAMED_CONTACT, isDefault: !overrideOf.has(slug) }));
  return { queue, commandSlugs, slots, bookings, contacts, landings };
}
