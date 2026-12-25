import { selectDataBackend, storeDb } from "@/app/_lib/data-backend";
import { CONTROL_DOMAIN, defaultOwnerAccountAddress } from "@/app/_lib/leads/delivery";
import { appGbpStore } from "@/app/_lib/gbp/wiring";
import { loadProspect, loadProspectVertical } from "@/app/_lib/sites/store";
import { loadSubscription } from "@/app/_lib/billing/store";
import { pgHelpersOf } from "@/lib/providers/db/postgres";
import { transactionalEmailFromEnv } from "@/lib/providers/email/select";
import type { DrainDeps } from "./drain";
import type { OutboxStore } from "./outbox";
import { postgresOutboxStore } from "./outbox-postgres";
import { postedKey } from "./posted-key";
import { stampNotified } from "./stamp";

/**
 * Production wiring for the owner notice outbox. The postgres store in
 * postgres mode when the `Db` in hand is the shared adapter, else null (files
 * mode, fakes): with null nothing is queued and the cron answers
 * `no_outbox`. Migration 0086 is applied in production (verified Dec 22,
 * 2026). Building anything here reads nothing and sends nothing.
 */
export function appOutboxStore(): OutboxStore | null {
  try {
    if (selectDataBackend() !== "postgres") return null;
    const helpers = pgHelpersOf(storeDb());
    return helpers ? postgresOutboxStore(helpers) : null;
  } catch {
    return null;
  }
}

export function appDrainDeps(store: OutboxStore): DrainDeps {
  const gbp = appGbpStore();
  return {
    store,
    sender: () => transactionalEmailFromEnv(),
    ownerAddress: (slug) => defaultOwnerAccountAddress(slug),
    businessName: async (slug) => (await loadProspect(slug))?.facts.displayName ?? null,
    accountUrl: () => `https://${CONTROL_DOMAIN}/account`,
    ...(gbp
      ? {
          waitingDrafts: async (slug: string) => {
            // Loaded here: the reply wiring imports the gate, which imports this file.
            const [{ replyWiring }, { replyPlanAllows }, { countWaitingDrafts }] = await Promise.all([import("@/app/_lib/review-replies/wiring"), import("@/app/_lib/review-replies/owner"), import("@/app/_lib/review-replies/waiting")]);
            return countWaitingDrafts(slug, { gbpStore: gbp, replies: replyWiring().replies, planAllows: async (s) => replyPlanAllows(await loadSubscription(s)), packOf: (s) => loadProspectVertical(s) });
          },
          stillUnconfirmed: async (slug: string, dedupeKey: string) => {
            const { replyWiring } = await import("@/app/_lib/review-replies/wiring");
            const open = await replyWiring().replies.attempts.list(slug);
            return open.some((a) => !a.confirmedAt && postedKey(a.reviewId, new Date(a.attemptedAt)) === dedupeKey);
          },
        }
      : {}),
    now: () => new Date(),
    log: (line) => console.warn(line),
    ...(gbp ? { stampNotified: (row, at) => stampNotified(gbp, row, at) } : {}),
  };
}
