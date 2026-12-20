import { loadFactsGate, type FactsGateDeps } from "@/app/_lib/accounts/fact-confirm";
import type { FactsGate } from "@/app/_lib/accounts/fact-confirm-gate";
import { selectDataBackend, storeDb } from "@/app/_lib/data-backend";
import { planTierFor } from "@/app/_lib/sites/plan-tier";
import { loadProspect } from "@/app/_lib/sites/store";
import { pgHelpersOf } from "@/lib/providers/db/postgres";
import { BusinessFacts } from "@/lib/schemas/site";
import type { GbpProvider } from "@/lib/providers/types";
import type { DriftInputs, DriftItemStore, DriftRunDeps } from "./drift";
import { postgresDriftItemStore } from "./drift-store-postgres";
import type { GbpStore } from "./store";
import { appGbpStore, liveManagerAdapters } from "./wiring";
import { enqueueNotice } from "@/app/_lib/owner-notices/outbox";
import { appOutboxStore } from "@/app/_lib/owner-notices/wiring";
import type { DriftDecideDeps } from "./drift-decide";
import { profileWebsiteLink } from "./website-link";

/**
 * The deps for the Command drift check (issue #64, slice 64-B), assembled and
 * NOT used: `defaultGbpDriftRouteDeps().build` stays `() => null` until Brendan
 * approves migration 0075 (not applied anywhere). Nothing calls this builder.
 *
 * Returns null when any piece is missing (no Postgres store, no item table
 * adapter, no Google credentials), so the cron answers `no_deps`. Building the
 * deps makes no Google call and writes nothing.
 *
 * Only what the owner confirmed reaches the planner (INV-6): `inputsOf` answers
 * null unless the facts gate reads `confirmed` for the facts the live site
 * states (a draft's confirmation does not count), and then names only the
 * profile fields among the confirmed rows. The website link comes from
 * `profileWebsiteLink`, the same resolver the /account panel uses, or is absent.
 */

const PROFILE_FACT_KEYS = ["phone", "hours", "serviceArea", "services"] as const;

export interface DriftWiringOverrides {
  readonly store?: GbpStore | null;
  readonly items?: DriftItemStore | null;
  readonly gbp?: () => GbpProvider;
  readonly tierOf?: DriftRunDeps["tierOf"];
  readonly loadFacts?: (slug: string) => Promise<unknown>;
  readonly factsGate?: (slug: string) => Promise<FactsGate>;
  readonly websiteLink?: (slug: string) => Promise<string | null>;
}

function appDriftItemStoreOrNull(): DriftItemStore | null {
  try {
    if (selectDataBackend() !== "postgres") return null;
    const helpers = pgHelpersOf(storeDb());
    return helpers ? postgresDriftItemStore(helpers) : null;
  } catch {
    return null;
  }
}

/** The inputs for one tenant, or null when anything is unconfirmed, unread or draft-only. */
export async function driftInputsOf(
  slug: string,
  read: { loadFacts: (slug: string) => Promise<unknown>; factsGate: (slug: string) => Promise<FactsGate>; websiteLink?: (slug: string) => Promise<string | null> },
): Promise<DriftInputs | null> {
  const gate = await read.factsGate(slug);
  if (gate.kind !== "confirmed" || gate.draft === true) return null;
  const record = await read.loadFacts(slug);
  const parsed = BusinessFacts.safeParse(record);
  if (!parsed.success) return null;
  const confirmed = new Set<string>(gate.rows.map((r) => r.key).filter((k) => (PROFILE_FACT_KEYS as readonly string[]).includes(k)));
  if (confirmed.size === 0) return null;
  const { phone, hours, serviceArea, services } = parsed.data;
  const link = read.websiteLink ? await read.websiteLink(slug).catch(() => null) : null;
  return { facts: { phone, hours, serviceArea, services }, confirmed, ...(link ? { publishedSiteUrl: link } : {}) };
}

/** `driftInputsOf` over the live facts and the live facts gate. Also the /account profile panel's reader (slice 64-A). */
export function appDriftInputsOf(slug: string): Promise<DriftInputs | null> {
  return driftInputsOf(slug, { loadFacts: async (s) => (await loadProspect(s))?.facts ?? null, factsGate: (s) => loadFactsGate(s, {}), websiteLink: (s) => profileWebsiteLink(s) });
}

export function buildGbpDriftDeps(overrides: DriftWiringOverrides = {}): DriftRunDeps | null {
  try {
    const store = "store" in overrides ? overrides.store : appGbpStore();
    const items = "items" in overrides ? overrides.items : appDriftItemStoreOrNull();
    if (!store || !items) return null;
    const gbp = (overrides.gbp ?? (() => liveManagerAdapters().gbp))();
    const gateDeps: FactsGateDeps = {};
    const read = {
      loadFacts: overrides.loadFacts ?? (async (slug: string) => (await loadProspect(slug))?.facts ?? null),
      factsGate: overrides.factsGate ?? ((slug: string) => loadFactsGate(slug, gateDeps)),
      websiteLink: overrides.websiteLink ?? ((slug: string) => profileWebsiteLink(slug)),
    };
    return {
      store,
      gbp,
      items,
      connections: async (unread) => {
        // Tenants that have an accepted invitation, then their live connections.
        const slugs = [...new Set((await store.invites()).filter((i) => i.state === "accepted").map((i) => i.tenantSlug))];
        const out = [];
        const errors: unknown[] = [];
        for (const slug of slugs) {
          try {
            out.push(...(await store.connections(slug)).filter((c) => !c.revokedAt));
          } catch (e) {
            // One tenant failing never stops the rest.
            errors.push(e);
            unread?.(slug);
            console.error(`[gbp] drift: connections not read for ${slug}`);
          }
        }
        // Every read failing is an outage, not an empty run.
        if (errors.length > 0 && errors.length === slugs.length) throw errors[0];
        return out;
      },
      tierOf: overrides.tierOf ?? (async (slug) => (await planTierFor(slug)) ?? null),
      inputsOf: (slug) => driftInputsOf(slug, read),
    };
  } catch {
    return null;
  }
}

/**
 * The deps for the owner's approve or dismiss click on a drift item (slice
 * 64-B). Null when the Postgres store, the item table adapter or the Google
 * credentials are missing, so the action answers unavailable. Building them
 * makes no Google call and writes nothing; `approveDriftItem` and
 * `dismissDriftItem` answer `disabled` before they read anything while
 * `GBP_ENABLED` is false. The write's 48-hour notice is queued in the owner
 * notice outbox (sent only once `GBP_CHANGE_NOTICE_APPROVED` is true).
 */
export function appDriftDecideDeps(overrides: DriftWiringOverrides = {}): DriftDecideDeps | null {
  const run = buildGbpDriftDeps(overrides);
  if (!run) return null;
  return {
    store: run.store,
    gbp: run.gbp,
    items: run.items,
    tierOf: run.tierOf,
    inputsOf: run.inputsOf,
    notify: async (written) => {
      const now = new Date();
      await enqueueNotice(appOutboxStore(), {
        tenantSlug: written.slug,
        dedupeKey: written.actionId,
        payload: { kind: "gbp_change", actionId: written.actionId, changes: written.changes.map(({ field, label, after }) => ({ field, label, after })), changedAt: now.toISOString() },
        now,
      });
    },
  };
}
