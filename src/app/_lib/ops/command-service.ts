import { listSubscriptions } from "./subscriptions";
import { commandPlanAllows, commandServiceStore } from "@/app/_lib/command-service/store";
import { DEFAULT_NAMED_CONTACT } from "@/app/_lib/command-service/contact";
import { refreshQueue, type RefreshQueueRow } from "@/app/_lib/command-service/refresh";
import { landingServeViolations } from "@/app/_lib/command-service/landing";
import { defaultPublishSource } from "@/app/_lib/publish/pages";
import type { ServedGateAuditSource } from "./served-gate-audit";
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
  readonly landings: ReadonlyArray<LandingPageRow & { readonly capRefusal?: string | null }>;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Issue #500: why the page cap refuses each live landing page, read when the
 * view loads with the same rule serving uses. Keyed by row id. A page on a
 * plan that serves none is not marked.
 */
async function capRefusals(landings: readonly LandingPageRow[], subs: Awaited<ReturnType<typeof listSubscriptions>>, source: ServedGateAuditSource) {
  const out = new Map<string, string>();
  for (const slug of new Set(landings.map((l) => l.slug))) {
    const sub = subs.find((s) => s.slug === slug);
    if (!sub || !commandPlanAllows(sub)) continue;
    const mine = landings.filter((l) => l.slug === slug);
    try {
      const record = await source.prospect(slug);
      const served = record ? await source.served(slug) : null;
      if (!record || !served?.inputs) continue;
      for (const landing of mine) {
        const found = landingServeViolations(served.inputs, record.facts, landing.path, mine, sub.tier);
        if (found.length === 0) continue;
        const own = [...new Set(found.filter((v) => v.path === landing.path).map((v) => v.kind))];
        out.set(landing.id, own.length > 0 ? `${own.join(" and ")} past the cap` : "the site is over the page cap");
      }
    } catch {
      for (const landing of mine) out.set(landing.id, "the page cap could not be checked");
    }
  }
  return out;
}

export async function loadOpsCommandView(
  table: CommandServiceTable = commandServiceStore(),
  now: Date = new Date(),
  source: ServedGateAuditSource = defaultPublishSource(),
): Promise<OpsCommandView> {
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
  const refused = await capRefusals(landings, subs, source);
  return { queue, commandSlugs, slots, bookings, contacts, landings: landings.map((l) => ({ ...l, capRefusal: refused.get(l.id) ?? null })) };
}
