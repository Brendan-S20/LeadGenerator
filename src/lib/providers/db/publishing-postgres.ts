import { z } from "zod";
import { DbError } from "./errors";
import type { PgHelpers } from "./photos-postgres";
import { PUBLISH_EVENT_ACTIONS, PUBLISH_EVENTS_TABLE, PUBLISH_REVIEWS_TABLE, validEvent, validReview } from "./publishing";
import type { PublishEventRow, PublishingTable, PublishReviewRow } from "./types";

/** `Db.publishing` over 0032's two append-only tables. Every method is keyed by the tenant's slug. */

const Timestamp = z.string().refine((s) => !Number.isNaN(new Date(s).getTime()), "timestamp");
const iso = (s: string) => new Date(s).toISOString();

const REVIEW_COLS = "account_id, owner_email, site_ref, pages_sha256, paths, confirmed_at";
const RawReview = z.object({
  account_id: z.string(),
  owner_email: z.string(),
  site_ref: z.string(),
  pages_sha256: z.string(),
  paths: z.array(z.string()),
  confirmed_at: Timestamp,
});

const EVENT_COLS = "action, result, actor, site_ref, rules, at";
const RawEvent = z.object({
  action: z.enum(PUBLISH_EVENT_ACTIONS as [PublishEventRow["action"], ...PublishEventRow["action"][]]),
  result: z.string(),
  actor: z.string(),
  site_ref: z.string().nullable(),
  rules: z.array(z.string()),
  at: Timestamp,
});

export function postgresPublishing(h: PgHelpers): PublishingTable {
  const { client, run, exec, one, rows, tenantIdFor } = h;

  async function tenantIdOrNull(op: string, slug: string): Promise<string | null> {
    try {
      return await tenantIdFor(op, slug);
    } catch (error) {
      if (error instanceof DbError && error.kind === "not_found") return null;
      throw error;
    }
  }

  const review = (slug: string, raw: z.infer<typeof RawReview>): PublishReviewRow => ({
    slug,
    accountId: raw.account_id,
    ownerEmail: raw.owner_email,
    siteRef: raw.site_ref,
    pagesSha256: raw.pages_sha256,
    paths: raw.paths,
    confirmedAt: iso(raw.confirmed_at),
  });

  return {
    recordReview: (slug, input) =>
      run("publishing.recordReview", async () => {
        const op = "publishing.recordReview";
        const r = validReview(op, input);
        const tenantId = await tenantIdFor(op, slug);
        const inserted = await rows(
          op,
          RawReview,
          client
            .from(PUBLISH_REVIEWS_TABLE)
            .insert({
              tenant_id: tenantId,
              account_id: r.accountId,
              owner_email: r.ownerEmail,
              site_ref: r.siteRef,
              pages_sha256: r.pagesSha256,
              paths: [...r.paths],
              confirmed_at: r.confirmedAt.toISOString(),
            })
            .select(REVIEW_COLS),
        );
        const row = inserted[0];
        if (!row) throw new DbError("malformed_response", op, {}, "Insert returned no row.");
        return review(slug, row);
      }),

    latestReview: (slug) =>
      run("publishing.latestReview", async () => {
        const op = "publishing.latestReview";
        const tenantId = await tenantIdOrNull(op, slug);
        if (tenantId === null) return null;
        const raw = await one(
          op,
          RawReview,
          client
            .from(PUBLISH_REVIEWS_TABLE)
            .select(REVIEW_COLS)
            .eq("tenant_id", tenantId)
            .order("confirmed_at", { ascending: false })
            .order("id", { ascending: false })
            .limit(1)
            .maybeSingle(),
        );
        return raw ? review(slug, raw) : null;
      }),

    logEvent: (slug, event) =>
      run("publishing.logEvent", async () => {
        const op = "publishing.logEvent";
        const e = validEvent(op, event);
        const tenantId = await tenantIdFor(op, slug);
        await exec(
          op,
          client.from(PUBLISH_EVENTS_TABLE).insert({
            tenant_id: tenantId,
            action: e.action,
            result: e.result,
            actor: e.actor,
            site_ref: e.siteRef,
            rules: [...e.rules],
            at: e.at.toISOString(),
          }),
        );
      }),

    latestEvent: (slug, action) =>
      run("publishing.latestEvent", async () => {
        const op = "publishing.latestEvent";
        const tenantId = await tenantIdOrNull(op, slug);
        if (tenantId === null) return null;
        let query = client.from(PUBLISH_EVENTS_TABLE).select(EVENT_COLS).eq("tenant_id", tenantId);
        if (action !== undefined) query = query.eq("action", action);
        const raw = await one(op, RawEvent, query.order("at", { ascending: false }).order("id", { ascending: false }).limit(1).maybeSingle());
        return raw
          ? { slug, action: raw.action, result: raw.result, actor: raw.actor, siteRef: raw.site_ref, rules: raw.rules, at: iso(raw.at) }
          : null;
      }),
  };
}
