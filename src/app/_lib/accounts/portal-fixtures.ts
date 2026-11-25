import { loadProspect } from "@/app/_lib/sites/store";
import { emptySubscription, loadSubscription, overwriteSubscription } from "@/app/_lib/billing/store";
import { currentFakeBilling } from "@/app/_lib/billing/bootstrap";
import { changeRequestStore } from "@/app/_lib/change-requests/store";
import { createSession, type AccountSession } from "./session";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { addOwnerPair, ownerGalleryStore, type GalleryPhotoTables } from "@/app/_lib/owner-gallery/store";
import { ownerAltText } from "@/app/_lib/photos/alt";
import type { PhotoTables } from "@/app/_lib/photos/tables";
import type { ReviewTables } from "@/app/_lib/photos/review-tables";
import type { OwnerBytesStore } from "@/lib/providers/storage/types";
import type { BusinessFacts } from "@/lib/schemas/site";
import { slotsFor } from "@/lib/photos/slots";

/**
 * Two TEST subscribers for walking the portal (issue #172) under a local
 * `next dev`, files backend only. Nothing here runs anywhere else:
 * `fixtureSignInAllowed` is the gate, and the route that uses it answers 404
 * whenever it is false. The businesses are the invented Cobbanridge Roofing
 * sample under fixture slugs; the owners are `.invalid` addresses that can
 * receive nothing. No magic link is minted or opened: the route writes a
 * session to the local files store, the same thing the screenshot scripts do.
 *
 *   pending  an active TEST plan, pages waiting for the owner's review, two
 *            open change requests with due dates
 *   clear    an active TEST plan, the site live and reviewed, one request done
 *   gallery  an active TEST Growth plan, the site live, six approved TEST job
 *            photos (synthetic stripes drawn here, no camera, no person, no
 *            real job: INV-14) and two before and after pairs on Photos, with
 *            a third job left unpaired so the add form has something to pair
 *
 * The sites themselves are built once by `npm run portal:fixtures` (a fixture
 * replay through the QA gate, no model call); this module does the in-process
 * half: the plan through the fake checkout, the change requests in the
 * in-memory store files mode uses, and the session.
 */

export type PortalFixtureId = "pending" | "clear" | "gallery";

export interface PortalFixture {
  readonly id: PortalFixtureId;
  readonly slug: string;
  readonly email: string;
  readonly accountId: string;
  /** The fixture business's own tenant id, so no two fixtures share photo or pair records. */
  readonly tenantId: string;
}

export const PORTAL_FIXTURES: Readonly<Record<PortalFixtureId, PortalFixture>> = {
  pending: {
    id: "pending",
    slug: "fixture-portal-pending",
    email: "test-pending-owner@example.invalid",
    accountId: "acct_fixture_portal_pending",
    tenantId: "00000000-0000-4000-8000-000000001721",
  },
  clear: {
    id: "clear",
    slug: "fixture-portal-clear",
    email: "test-clear-owner@example.invalid",
    accountId: "acct_fixture_portal_clear",
    tenantId: "00000000-0000-4000-8000-000000001722",
  },
  gallery: {
    id: "gallery",
    slug: "fixture-portal-gallery",
    email: "test-gallery-owner@example.invalid",
    accountId: "acct_fixture_portal_gallery",
    tenantId: "00000000-0000-4000-8000-000000001723",
  },
};

export function isPortalFixtureId(value: unknown): value is PortalFixtureId {
  return value === "pending" || value === "clear" || value === "gallery";
}

/** Names whose presence means a hosted store or a real provider could be reached. */
export const LIVE_ENV_NAMES: readonly string[] = [
  "SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "DATABASE_URL",
  "POSTGRES_URL",
  "STRIPE_SECRET_KEY",
  "VERCEL",
  "VERCEL_ENV",
  // Provider credentials a local .env could hold: a fixture session must reach none of them.
  "HOSTING_VERCEL_TOKEN",
  "VERCEL_API_TOKEN",
  "RESEND_API_KEY",
  "NORTHLIGHT_SMTP_HOST",
  "NORTHLIGHT_SMTP_PASS",
  "GBP_MANAGER_REFRESH_TOKEN",
  "TWILIO_AUTH_TOKEN",
];

/** The gallery fixture's photos live in the dev process's in-memory owner photo store, which this local setting turns on. */
export const OWNER_BYTES_LOCAL = { name: "NORTHLIGHT_OWNER_BYTES", value: "memory" } as const;

// ------------------------------------------------------------ the gallery fixture

const GALLERY_REQUEST_ID = "00000000-0000-4000-8000-0000000017a0";
const GALLERY_GRANT_ID = "00000000-0000-4000-8000-0000000017a1";

/** Six TEST job photos, fixed ids, one per roofing before and after slot. */
export const GALLERY_PHOTOS: readonly { readonly id: string; readonly slot: string; readonly kind: "before" | "after"; readonly hue: number }[] = [
  { id: "00000000-0000-4000-8000-0000000017b1", slot: "job1_before", kind: "before", hue: 18 },
  { id: "00000000-0000-4000-8000-0000000017b2", slot: "job1_after", kind: "after", hue: 18 },
  { id: "00000000-0000-4000-8000-0000000017b3", slot: "job2_before", kind: "before", hue: 200 },
  { id: "00000000-0000-4000-8000-0000000017b4", slot: "job2_after", kind: "after", hue: 200 },
  { id: "00000000-0000-4000-8000-0000000017b5", slot: "job3_before", kind: "before", hue: 30 },
  { id: "00000000-0000-4000-8000-0000000017b6", slot: "job3_after", kind: "after", hue: 30 },
];

/** Two pairs, captioned with the Cobbanridge fixture's own confirmed job lines (the caption check reads its facts). */
const GALLERY_PAIRS: readonly { readonly before: string; readonly after: string; readonly caption: string }[] = [
  { before: GALLERY_PHOTOS[0]!.id, after: GALLERY_PHOTOS[1]!.id, caption: "Full tear-off and new architectural shingles on a two-story house" },
  { before: GALLERY_PHOTOS[2]!.id, after: GALLERY_PHOTOS[3]!.id, caption: "Leak around a chimney fixed with new flashing" },
];

/** A synthetic "roof": drawn stripes, worn before and even after. Same bytes every time for the same inputs. */
export async function syntheticJobPhoto(kind: "before" | "after", hue: number): Promise<Uint8Array> {
  const rows = Array.from({ length: 16 }, (_, i) => {
    const y = i * 75;
    const shade = kind === "before" ? 38 + ((i * 37) % 23) : 30 + (i % 2) * 6;
    const sat = kind === "before" ? 8 : 22;
    return `<rect x="0" y="${y}" width="1600" height="72" fill="hsl(${hue},${sat}%,${shade}%)"/><rect x="0" y="${y + 72}" width="1600" height="3" fill="hsl(${hue},10%,18%)"/>`;
  }).join("");
  const sky = kind === "before" ? "hsl(210,10%,70%)" : "hsl(205,45%,72%)";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1200"><rect width="1600" height="1200" fill="${sky}"/><g transform="translate(0,260) skewY(-6)">${rows}</g></svg>`;
  return new Uint8Array(await sharp(Buffer.from(svg)).png().toBuffer());
}

/**
 * Seeds the gallery fixture's photo records into the files photo store,
 * through the same tables the photo link writes: one TEST link, one TEST
 * consent grant (local only, an `.invalid` owner, evidence says so), six
 * photos as the link would store them, each approved as the operator's
 * review would. `bytes` is any owner photo store, used only to compute what
 * the stored master is. Idempotent: a second run finds the rows and stops.
 */
export async function seedGalleryPhotoRecords(
  f: PortalFixture,
  businessName: string,
  deps: { readonly tables: PhotoTables; readonly review: ReviewTables; readonly bytes: Pick<OwnerBytesStore, "put">; readonly now?: Date },
): Promise<void> {
  if (await deps.tables.ownerMedia.getById(f.slug, GALLERY_PHOTOS[0]!.id)) return;
  const now = deps.now ?? new Date();
  const at = now.toISOString();
  await deps.tables.photoRequests.mint(f.slug, {
    id: GALLERY_REQUEST_ID,
    pack: "trades_replacement",
    accountId: f.accountId,
    tokenSha256: createHash("sha256").update(`fixture-portal-gallery-local-only:${GALLERY_REQUEST_ID}`).digest("hex"),
    createdAt: at,
    expiresAt: new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000).toISOString(),
    maxPhotos: 24,
  });
  await deps.tables.sitePhotoGrants.insert(f.slug, {
    id: GALLERY_GRANT_ID,
    grantedBy: `photo_link:${GALLERY_REQUEST_ID} account:${f.accountId}`,
    grantedAt: at,
    evidence: "TEST fixture grant for the local portal walk-through (issue #172). Not a real owner; never leaves this machine.",
  });
  await deps.tables.photoRequests.attachGrant(f.slug, GALLERY_REQUEST_ID, GALLERY_GRANT_ID);
  for (const p of GALLERY_PHOTOS) {
    const stored = await deps.bytes.put({ tenantId: f.tenantId, mediaId: p.id, bytes: await syntheticJobPhoto(p.kind, p.hue) });
    await deps.tables.ownerMedia.insertPending(f.slug, {
      id: p.id,
      slot: p.slot,
      storagePath: stored.storagePath,
      altText: ownerAltText(businessName, slotsFor("trades_replacement").find((s) => s.id === p.slot)!),
      consentGrantId: GALLERY_GRANT_ID,
      photoRequestId: GALLERY_REQUEST_ID,
      width: stored.width,
      height: stored.height,
      bytes: stored.byteLength,
      contentSha256: stored.sha256,
      clientUploadId: null,
    });
    await deps.review.ownerReview.approve(f.slug, p.id, { reviewedBy: "TEST fixture", at });
  }
}

/** Puts the six photos' bytes and their variants into this process's owner photo store (it is in memory, so once per process). */
async function ensureGalleryBytes(f: PortalFixture, bytes: Pick<OwnerBytesStore, "put" | "writeVariants">): Promise<void> {
  for (const p of GALLERY_PHOTOS) {
    await bytes.put({ tenantId: f.tenantId, mediaId: p.id, bytes: await syntheticJobPhoto(p.kind, p.hue) });
    await bytes.writeVariants({ tenantId: f.tenantId, mediaId: p.id });
  }
}

/** The two pairs, through the same function the Photos tab's form calls, once per process (files mode keeps pairs in memory). */
async function ensureGalleryPairs(f: PortalFixture, facts: BusinessFacts, tables: GalleryPhotoTables, now: Date): Promise<void> {
  const store = ownerGalleryStore();
  if ((await store.list(f.slug)).length > 0) return;
  for (const pair of GALLERY_PAIRS) {
    const added = await addOwnerPair(
      f.slug,
      { state: "active", tier: "growth" },
      { beforeMediaId: pair.before, afterMediaId: pair.after, caption: pair.caption, setBy: f.accountId },
      { facts, packId: "trades_replacement", tables, store, now },
    );
    if (!added.ok) throw new Error(`the gallery fixture pair was refused: ${added.reason}`);
  }
}

/**
 * Local development, the files backend named explicitly, and nothing that
 * reaches a hosted database, Stripe or Vercel. All four, or no.
 */
export function fixtureSignInAllowed(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  if (env.NODE_ENV !== "development") return false;
  if (env.DATA_BACKEND?.trim() !== "files") return false;
  return LIVE_ENV_NAMES.every((name) => !env[name] || env[name]!.trim() === "");
}

export type FixturePrepared =
  | { readonly ok: true; readonly session: AccountSession }
  | { readonly ok: false; readonly why: "not_seeded" | "owner_bytes" };

/** The in-process pieces the gallery fixture needs, passed in so this module reads no wiring of its own. */
export interface GalleryFixtureDeps {
  readonly tables: GalleryPhotoTables;
  readonly bytes: Pick<OwnerBytesStore, "put" | "writeVariants">;
}

const DAY = 24 * 60 * 60 * 1000;

/** The plan, the requests and a fresh session for one fixture. Idempotent across visits. */
export async function preparePortalFixture(
  id: PortalFixtureId,
  now: Date = new Date(),
  gallery?: () => GalleryFixtureDeps | null,
): Promise<FixturePrepared> {
  const f = PORTAL_FIXTURES[id];
  const prospect = await loadProspect(f.slug);
  if (!prospect) return { ok: false, why: "not_seeded" };
  const galleryDeps = id === "gallery" ? (gallery?.() ?? null) : null;
  if (id === "gallery" && galleryDeps === null) return { ok: false, why: "owner_bytes" };

  // The plan: through the same fake checkout local development uses, so the
  // provider read behind the plan lines answers. The fake lives in this
  // process, so after a restart the record is reset and bought again.
  const fake = currentFakeBilling();
  let record = await loadSubscription(f.slug);
  const known = record.activeSessionId
    ? await fake.subscriptions
        .inspect({ sessionId: record.activeSessionId })
        .then(() => true)
        .catch(() => false)
    : false;
  if (record.state !== "active" || !known) {
    await overwriteSubscription({
      ...emptySubscription(f.slug),
      state: "claimed",
      ownerEmail: f.email,
      accountId: f.accountId,
      claimedAt: now.toISOString(),
    });
    const { sessionId } = await fake.createCheckoutSession({ tenantSlug: f.slug, tier: "growth" });
    await fake.completeCheckout(sessionId);
    record = await loadSubscription(f.slug);
  }

  // The gallery: the photos' bytes and the two pairs, once per process.
  if (galleryDeps) {
    await ensureGalleryBytes(f, galleryDeps.bytes);
    await ensureGalleryPairs(f, prospect.facts, galleryDeps.tables, now);
  }

  // The change requests, once per process (files mode keeps them in memory).
  const store = changeRequestStore();
  if ((await store.listForTenant(f.slug)).length === 0) {
    if (id === "pending") {
      const a = await store.insert(f.slug, {
        requestedBy: f.accountId,
        summary: "Add Saturday hours to the contact page",
        pagePath: "/contact",
        detail: "We are open 8 to noon on Saturdays now.",
        requestedAt: new Date(now.getTime() - 1 * DAY),
      });
      await store.insert(f.slug, {
        requestedBy: f.accountId,
        summary: "Change the hero photo to the crew shot",
        pagePath: "/",
        detail: null,
        requestedAt: new Date(now.getTime() - 3 * DAY),
      });
      await store.updateStatus(f.slug, a.id, "in_progress", now);
    } else if (id === "clear") {
      const done = await store.insert(f.slug, {
        requestedBy: f.accountId,
        summary: "Fix the spelling of our street",
        pagePath: "/contact",
        detail: null,
        requestedAt: new Date(now.getTime() - 5 * DAY),
      });
      await store.updateStatus(f.slug, done.id, "done", now);
    }
  }

  const session = await createSession({ accountId: f.accountId, email: f.email, slug: f.slug }, { now });
  return { ok: true, session };
}
