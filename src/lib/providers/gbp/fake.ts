import type { GbpReadOptions, GbpLocation, GbpLocationRef, GbpProfilePatch, GbpProvider, GbpReviewPage } from "../types";
import { GbpError } from "./errors";
import { normalizeHours } from "./hours";
import { localPostBody, profilePatchBody, replyTargetRef } from "./http";

/**
 * An in-memory Business Profile for tests and files mode (issue #64). It holds
 * one location per id, records every write with the consent grant id it was
 * given, and applies the same input checks as the live adapter (it reuses
 * `profilePatchBody`), so a test that passes here does not send a write the
 * live adapter would refuse.
 *
 * Nothing here is Business Profile Content: the tests build it in code, and it
 * never lands in a committed fixture (INV-21, INV-22).
 */

export type FakeGbpWrite =
  | { kind: "updateInfo"; ref: GbpLocationRef; patch: GbpProfilePatch; consentGrantId: string }
  | { kind: "createPost"; ref: GbpLocationRef; body: string; consentGrantId: string; post: Record<string, unknown> }
  | { kind: "replyToReview"; ref: GbpLocationRef; reviewId: string; body: string; consentGrantId: string };

export interface FakeGbp extends GbpProvider {
  readonly writes: FakeGbpWrite[];
  /** Sets Google's pending updates (diffMask field names) for one location. */
  suggest(ref: GbpLocationRef, fields: string[]): void;
  /** Makes the next call fail with this kind, once. */
  failNext(kind: GbpError["kind"]): void;
  /** Makes the next `getReview` fail with this kind, once. `failNext` leaves that read alone. */
  failNextReviewRead(kind: GbpError["kind"]): void;
  /** Replaces what Google holds for one location's reviews. */
  setReviews(ref: GbpLocationRef, page: GbpReviewPage): void;
  location(ref: GbpLocationRef): GbpLocation | undefined;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const key = (ref: GbpLocationRef) => `${ref.accountId}/${ref.locationId}`;

export function fakeGbpProvider(
  seed: { locations?: GbpLocation[]; reviews?: Record<string, GbpReviewPage>; suggested?: Record<string, string[]> } = {},
): FakeGbp {
  const locations = new Map<string, GbpLocation>((seed.locations ?? []).map((l) => [key(l.ref), l]));
  const reviews = new Map<string, GbpReviewPage>(Object.entries(seed.reviews ?? {}));
  const writes: FakeGbpWrite[] = [];
  const suggested = new Map<string, string[]>(Object.entries(seed.suggested ?? {}));
  let pending: GbpError["kind"] | null = null;
  let pendingRead: GbpError["kind"] | null = null;

  function gate(ref: GbpLocationRef, consentGrantId?: string): GbpLocation {
    if (consentGrantId !== undefined && !UUID.test(consentGrantId)) throw new GbpError("no_consent", "a write needs the consent grant id it relies on (INV-1)");
    if (pending) {
      const kind = pending;
      pending = null;
      throw new GbpError(kind, `fake failure: ${kind}`);
    }
    const found = locations.get(key(ref));
    if (!found) throw new GbpError("not_found", "no such location", 404);
    return found;
  }

  async function asked(opts: GbpReadOptions | undefined): Promise<void> {
    if (opts?.beforeSend && !(await opts.beforeSend())) throw new GbpError("unavailable", "the request was dropped before it was sent");
  }

  return {
    writes,
    suggest(ref, fields) {
      suggested.set(key(ref), fields);
    },
    failNext(kind) {
      pending = kind;
    },
    failNextReviewRead(kind) {
      pendingRead = kind;
    },
    setReviews(ref, page) {
      reviews.set(key(ref), page);
    },
    location: (ref) => locations.get(key(ref)),
    async getLocation(ref, opts) {
      await asked(opts);
      return gate(ref);
    },
    async listReviews(ref, opts) {
      await asked(opts);
      gate(ref);
      return reviews.get(key(ref)) ?? { reviews: [] };
    },
    async getReview(ref, reviewId, opts) {
      await asked(opts);
      if (pendingRead) {
        const kind = pendingRead;
        pendingRead = null;
        throw new GbpError(kind, `fake failure: ${kind}`);
      }
      if (!locations.has(key(ref))) throw new GbpError("not_found", "no such location", 404);
      const found = reviews.get(key(ref))?.reviews.find((r) => r.id === reviewId);
      if (!found) throw new GbpError("not_found", "no such review", 404);
      return found;
    },
    async replyToReview(args, opts) {
      await asked(opts);
      const { reviewId, body, consentGrantId } = args;
      if (!UUID.test(consentGrantId ?? "")) throw new GbpError("no_consent", "a write needs the consent grant id it relies on (INV-1)");
      const ref = replyTargetRef(args);
      gate(ref, consentGrantId);
      writes.push({ kind: "replyToReview", ref, reviewId, body, consentGrantId });
    },
    async createPost(input, opts) {
      await asked(opts);
      const { ref, body, consentGrantId } = input;
      gate(ref, consentGrantId);
      // The same checks as the live adapter, so a bad post fails here too.
      const post = localPostBody(input);
      writes.push({ kind: "createPost", ref, body, consentGrantId, post });
      return { name: `accounts/${ref.accountId}/locations/${ref.locationId}/localPosts/${writes.length}` };
    },
    async updateInfo({ ref, patch, consentGrantId }, opts) {
      await asked(opts);
      const current = gate(ref, consentGrantId);
      profilePatchBody(patch);
      writes.push({ kind: "updateInfo", ref, patch, consentGrantId });
      const hours = patch.hours ? normalizeHours(patch.hours as Record<string, string>) ?? undefined : current.hours;
      locations.set(key(ref), {
        ...current,
        ...(patch.phone !== undefined ? { primaryPhone: patch.phone } : {}),
        ...(patch.websiteUri !== undefined ? { websiteUri: patch.websiteUri } : {}),
        ...(hours ? { hours } : {}),
      });
    },
    async accountHoldsLocation(ref) {
      if (pending) {
        const kind = pending;
        pending = null;
        throw new GbpError(kind, `fake failure: ${kind}`);
      }
      return locations.has(key(ref));
    },
    async listSuggestedEdits(ref, opts) {
      await asked(opts);
      gate(ref);
      return (suggested.get(key(ref)) ?? []).map((field) => ({ field }));
    },
  };
}
