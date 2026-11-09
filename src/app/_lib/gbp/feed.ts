import { ProofFeed } from "@/lib/schemas/site";
import type { TierId } from "@/lib/providers/billing";
import { GBP_ENABLED } from "./flag";
import { REVIEW_CACHE_DAYS } from "./sync";
import type { CachedReview, GbpConnection } from "./store";

/**
 * The live proof feed a tenant site renders (issue #64): the cached Google
 * reviews as `gbp_live` reviews, with Google's aggregate and the link to the
 * profile on Google.
 *
 * Growth and Command only. Foundation gets no feed, so the published site
 * draws no reviews block (`reviewsBlock` renders nothing for an empty list
 * outside a preview).
 *
 * Selection is by date only: the newest `REVIEWS_SHOWN` reviews that carry
 * text, never filtered by rating (FTC 16 CFR 465, INV-4). A review is shown
 * whole or not at all: text longer than the schema's 900 characters, or an
 * owner reply longer than 600, is left off rather than cut, since Business
 * Profile Content may not be altered. Anything fetched more than 30 days ago
 * is dropped here as well as by the purge (INV-6).
 */

export const REVIEWS_SHOWN = 6;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function liveProofFeed(args: {
  tier: TierId;
  connection: GbpConnection | null;
  reviews: readonly CachedReview[];
  now?: Date;
  enabled?: boolean;
}): ProofFeed | undefined {
  if (!(args.enabled ?? GBP_ENABLED)) return undefined;
  if (args.tier === "foundation") return undefined;
  const { connection } = args;
  if (!connection || connection.revokedAt || !connection.lastSyncedAt) return undefined;
  const now = args.now ?? new Date();
  const cutoff = now.getTime() - REVIEW_CACHE_DAYS * 86_400_000;
  if (connection.lastSyncedAt.getTime() < cutoff) return undefined;

  const fresh = args.reviews
    .filter((r) => r.connectionId === connection.id && r.fetchedAt.getTime() >= cutoff)
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const shown = fresh
    .filter((r) => r.comment.length > 0 && r.comment.length <= 900 && r.author.length <= 60 && (r.ownerReply ?? "").length <= 600)
    .slice(0, REVIEWS_SHOWN);
  if (shown.length === 0) return undefined;

  const fetchedAt = connection.lastSyncedAt.toISOString();
  const aggregate =
    connection.averageRating !== null && connection.totalReviewCount !== null && connection.totalReviewCount > 0
      ? { averageRating: connection.averageRating, reviewCount: connection.totalReviewCount, aggregateProvenance: "gbp_live" as const }
      : {};
  return ProofFeed.parse({
    ...aggregate,
    reviews: shown.map((r) => ({
      provenance: "gbp_live",
      fetchedAt,
      author: r.author,
      rating: r.rating,
      date: `${MONTHS[r.createdAt.getUTCMonth()]} ${r.createdAt.getUTCFullYear()}`,
      body: r.comment,
      ...(r.ownerReply ? { ownerResponse: r.ownerReply } : {}),
    })),
    ...(connection.mapsUri ? { profileUrl: connection.mapsUri } : {}),
    fetchedAt,
  });
}
