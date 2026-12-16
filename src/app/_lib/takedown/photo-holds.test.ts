import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import type { ThrottleRule } from "@/app/_lib/accounts/throttle";
import { bytesAre, serveMedia, setMediaServeDepsForTests } from "@/app/_lib/media/serve";
import { placeholderVariant } from "@/app/_lib/media/placeholder";
import { approvePhotos } from "@/app/_lib/photos/review";
import { photoWorld, sendOwnerPhotos } from "@/app/_lib/photos/testing";
import { ownerPublishHold } from "@/app/_lib/publish/publish";
import { applyPublishWrite, defaultPublishWriteDeps, PUBLISH_AUDIT, type PublishWriteDeps } from "@/app/_lib/ops/publish-write";
import { opsCsrfToken } from "@/app/_lib/ops/csrf";
import { hashOperatorSecret, mintWriteSession, OPS_SESSION_COOKIE, OPS_SESSION_MAX_AGE_SECONDS } from "@/app/_lib/ops/gate";
import { installOpsAccounts, inMemoryOpsAccounts, type OpsAuditEntry, type ResolvedOpsSession } from "@/app/_lib/ops/accounts-db";
import { closeRemovedHold } from "@/app/_lib/ops/takedown-holds";
import { workQueue } from "@/app/_lib/ops/work-queue";
import { takedownsOverdueGroup } from "@/app/_lib/ops/takedowns";
import { inMemorySitePhotoHolds } from "@/lib/providers/db/site-photo-holds";
import { AUTO_HOLDS_PER_SITE_PER_DAY, autoHold, heldMediaIds, mediaIdFromTarget, startOfEtDay } from "./holds";
import { withHeldPhotos } from "./held-page";
import { installMemorySitePhotoHoldsForTests, installMemoryTakedownRequestsForTests, memorySitePhotoHolds, memoryTakedownRequests } from "./memory";
import { submitTakedown, type TakedownSubmitDeps } from "./store";

/**
 * Issue #257: a take-down request can name a photo, which is swapped for a
 * plain placeholder at once while the site stays up. Files backend and
 * in-memory stores only; TEST slugs and .example addresses. No Supabase.
 */

const SLUG = "alpha-roofing";
const AT = new Date("2026-11-17T15:00:00.000Z");
const M1 = "c0000000-0000-4000-8000-000000000001";
const M2 = "c0000000-0000-4000-8000-000000000002";
const M3 = "c0000000-0000-4000-8000-000000000003";
const M4 = "c0000000-0000-4000-8000-000000000004";

function form(fields: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
}

const person = { name: "Pat Test", email: "pat@alpha.example", relationship: "owner" };

function deps(patch: Partial<TakedownSubmitDeps> = {}): TakedownSubmitDeps & { noindexed: string[]; outcomes: string[] } {
  const noindexed: string[] = [];
  const outcomes: string[] = [];
  return {
    noindexed,
    outcomes,
    store: memoryTakedownRequests,
    throttle: async (_r: readonly ThrottleRule[]) => ({ ok: true }),
    client: "203.0.113.9",
    known: async (s) => s === SLUG,
    noindex: async (s) => void noindexed.push(s),
    siteMediaIds: async () => new Set([M1, M2, M3, M4]),
    holds: memorySitePhotoHolds,
    onHold: (o) => void outcomes.push(o),
    now: AT,
    ...patch,
  };
}

afterEach(() => {
  installMemoryTakedownRequestsForTests(null);
  installMemorySitePhotoHoldsForTests(null);
  setMediaServeDepsForTests(null);
});

describe("the form's scope and target", () => {
  it("a photo request naming a photo on this site is stored with its media id and held; the site is not noindexed", async () => {
    const d = deps();
    const out = await submitTakedown(SLUG, form({ ...person, scope: "photo", target: `https://${SLUG}.customerready.app/_media/${M1}/1280.webp` }), d);
    expect(out).toEqual({ status: "sent", scope: "photo" });
    const [row] = await memoryTakedownRequests().listForOps();
    expect(row).toMatchObject({ scope: "photo", mediaId: M1, resolvedAt: null });
    expect(d.outcomes).toEqual(["held"]);
    expect(d.noindexed).toEqual([]);
    expect([...(await heldMediaIds(SLUG, memorySitePhotoHolds))]).toEqual([M1]);
  });

  it("a photo address that is not on this site holds nothing and is stored for ops", async () => {
    const d = deps({ siteMediaIds: async () => new Set([M2]) });
    expect(await submitTakedown(SLUG, form({ ...person, scope: "photo", target: `/_media/${M1}/640.webp` }), d)).toEqual({ status: "sent", scope: "photo" });
    expect((await memoryTakedownRequests().listForOps())[0]).toMatchObject({ scope: "photo", mediaId: null });
    expect(d.outcomes).toEqual(["not_resolved"]);
    expect((await heldMediaIds(SLUG, memorySitePhotoHolds)).size).toBe(0);
  });

  it("a text request revokes indexing like a whole-site request, and holds nothing", async () => {
    const d = deps();
    expect(await submitTakedown(SLUG, form({ ...person, scope: "text", target: "The license line on the home page" }), d)).toEqual({ status: "sent", scope: "text" });
    expect(d.noindexed).toEqual([SLUG]);
    expect(d.outcomes).toEqual([]);
  });

  it("a whole-site request behaves as today: stored as site, noindexed, and it holds the owner's publish", async () => {
    const d = deps();
    expect(await submitTakedown(SLUG, form({ ...person, scope: "site" }), d)).toEqual({ status: "sent", scope: "site" });
    expect((await memoryTakedownRequests().listForOps())[0]).toMatchObject({ scope: "site", target: null, mediaId: null });
    expect(d.noindexed).toEqual([SLUG]);
    expect(await memoryTakedownRequests().openCountForTenant(SLUG)).toBe(1);
  });

  it("a photo or text request does not hold the owner's publish or the billing resume (openCountForTenant counts whole-site only)", async () => {
    await submitTakedown(SLUG, form({ ...person, scope: "photo", target: `/_media/${M1}/640.webp` }), deps());
    await submitTakedown(SLUG, form({ ...person, scope: "text", target: "a line" }), deps());
    expect(await memoryTakedownRequests().openCountForTenant(SLUG)).toBe(0);
    // The owner's publish guard reads the same count.
    const store = { state: async () => ({ status: "live" }), latestEvent: async () => null } as unknown as NonNullable<NonNullable<Parameters<typeof ownerPublishHold>[1]>["store"]>;
    expect(await ownerPublishHold(SLUG, { store, openTakedowns: (s) => memoryTakedownRequests().openCountForTenant(s) })).toBeNull();
    await submitTakedown(SLUG, form({ ...person, scope: "site" }), deps());
    expect(await ownerPublishHold(SLUG, { store, openTakedowns: (s) => memoryTakedownRequests().openCountForTenant(s) })).toBe("takedown_requested");
  });

  it("an unknown slug still answers sent for every scope, and stores and holds nothing", async () => {
    for (const scope of ["site", "photo", "text"] as const) {
      const d = deps();
      expect(await submitTakedown("nobody-test-roofing", form({ ...person, scope, target: `/_media/${M1}/640.webp` }), d)).toEqual({ status: "sent", scope });
      expect(d.outcomes).toEqual([]);
    }
    expect(await memoryTakedownRequests().listForOps()).toEqual([]);
    expect((await memorySitePhotoHolds().listForOps()).length).toBe(0);
  });

  it("a photo or text request needs a target; a bad scope is named; a form from before #257 is a whole-site request", async () => {
    expect(await submitTakedown(SLUG, form({ ...person, scope: "photo" }), deps())).toMatchObject({ status: "invalid", errors: ["target"], values: { scope: "photo" } });
    expect(await submitTakedown(SLUG, form({ ...person, scope: "page", target: "x" }), deps())).toMatchObject({ status: "invalid", errors: ["scope"] });
    expect(await submitTakedown(SLUG, form({ ...person, scope: "text", target: "x".repeat(501) }), deps())).toMatchObject({ status: "invalid", errors: ["target"] });
    expect(await submitTakedown(SLUG, form(person), deps())).toEqual({ status: "sent", scope: "site" });
  });

  it("reads the media id from a site image, an owner thumbnail or a bare id, and from nothing else", () => {
    expect(mediaIdFromTarget(`https://x.example/_media/${M1}/640.webp`)).toBe(M1);
    expect(mediaIdFromTarget(`/account/gallery-photo/${M1.toUpperCase()}`)).toBe(M1);
    expect(mediaIdFromTarget(M2)).toBe(M2);
    expect(mediaIdFromTarget("the photo of me on the about page")).toBeNull();
    expect(mediaIdFromTarget(`https://x.example/about?id=${M1}`)).toBeNull();
  });
});

describe("the automatic hold cap", () => {
  it(`holds at most ${AUTO_HOLDS_PER_SITE_PER_DAY} photos per site per Eastern day; past the cap the request waits for ops`, async () => {
    const d = deps();
    for (const id of [M1, M2, M3, M4]) await submitTakedown(SLUG, form({ ...person, scope: "photo", target: `/_media/${id}/640.webp` }), d);
    expect(d.outcomes).toEqual(["held", "held", "held", "cap_reached"]);
    expect((await memorySitePhotoHolds().openForTenant(SLUG)).map((h) => h.mediaId).sort()).toEqual([M1, M2, M3]);
    expect((await memoryTakedownRequests().listForOps()).map((r) => r.mediaId).sort()).toEqual([M1, M2, M3, M4]);
    // The next Eastern day opens a new allowance.
    const next = await autoHold(SLUG, "d0000000-0000-4000-8000-000000000009", M4, new Date("2026-11-18T05:30:00.000Z"), memorySitePhotoHolds);
    expect(next).toBe("held");
  });

  it("the day starts at Eastern midnight", () => {
    expect(startOfEtDay(new Date("2026-11-17T15:00:00.000Z")).toISOString()).toBe("2026-11-17T05:00:00.000Z");
    expect(startOfEtDay(new Date("2026-11-18T04:30:00.000Z")).toISOString()).toBe("2026-11-17T05:00:00.000Z");
    expect(startOfEtDay(new Date("2026-07-04T12:00:00.000Z")).toISOString()).toBe("2026-07-04T04:00:00.000Z");
  });
});

describe("serving a held photo", () => {
  const HOST = `${SLUG}.customerready.app`;
  const request = (id: string, file: string) =>
    new NextRequest(new URL(`http://${HOST}/_media/${id}/${file}`), { headers: new Headers({ host: HOST, "x-northlight-slug": SLUG }) });

  it("serves the plain placeholder on the next request with the same gate headers, and the real bytes after a restore", async () => {
    const world = photoWorld();
    const { ids } = await sendOwnerPhotos(world, SLUG, ["crew"]);
    const id = ids.crew as string;
    await approvePhotos(SLUG, [id], "Test Op", { tables: world.tables, review: world.review, bytes: world.bytes, now: () => world.now });
    setMediaServeDepsForTests({ owner: { tables: world.tables, bytes: world.bytes } });
    const opts = { isPublished: async () => true, held: (s: string) => heldMediaIds(s, memorySitePhotoHolds) };

    const real = await serveMedia(request(id, "640.webp"), { mediaId: id, file: "640.webp" }, opts);
    expect(real.status).toBe(200);
    const realBytes = new Uint8Array(await real.arrayBuffer());

    await memorySitePhotoHolds().hold(SLUG, { mediaId: id, requestId: null, heldBy: "operator:test", at: AT });
    for (const file of ["640.webp", "1280.avif"]) {
      const held = await serveMedia(request(id, file), { mediaId: id, file }, opts);
      expect(held.status).toBe(200);
      const format = file.endsWith("avif") ? "avif" : "webp";
      expect(held.headers.get("content-type")).toBe(`image/${format}`);
      expect(held.headers.get("cache-control")).toBe(real.headers.get("cache-control"));
      expect(held.headers.get("x-robots-tag")).toBe(real.headers.get("x-robots-tag"));
      expect(held.headers.get("cross-origin-resource-policy")).toBe("same-origin");
      const bytes = new Uint8Array(await held.arrayBuffer());
      expect(bytes).toEqual(placeholderVariant(format).bytes);
      expect(bytesAre(format, bytes)).toBe(true);
    }

    await memorySitePhotoHolds().release(SLUG, id, { outcome: "restored", releasedBy: "operator:test", at: AT });
    const back = await serveMedia(request(id, "640.webp"), { mediaId: id, file: "640.webp" }, opts);
    expect(back.status).toBe(200);
    expect(new Uint8Array(await back.arrayBuffer())).toEqual(realBytes);
  });

  it("a hold on another tenant changes nothing here", async () => {
    await memorySitePhotoHolds().hold("beta-plumbing", { mediaId: M1, requestId: null, heldBy: "operator:test", at: AT });
    expect((await heldMediaIds(SLUG, memorySitePhotoHolds)).size).toBe(0);
  });

  it("a held photo's img takes the neutral empty alt; every other img is untouched", () => {
    const page = `<picture><img src="/_media/${M1}/1280.webp" width="10" height="5" alt="Crew on a roof"></picture><img src="/_media/${M2}/1280.webp" alt="A truck">`;
    expect(withHeldPhotos(page, new Set([M1]))).toBe(`<picture><img src="/_media/${M1}/1280.webp" width="10" height="5" alt=""></picture><img src="/_media/${M2}/1280.webp" alt="A truck">`);
    expect(withHeldPhotos(page, new Set())).toBe(page);
  });

  it("the placeholder is a plain fill, not stock: no stock path, no credit, made from no library row", () => {
    const src = readFileSync(join(process.cwd(), "src/app/_lib/media/placeholder.ts"), "utf8");
    expect(src).not.toMatch(/stock-photos\/|pexels|stockPhotoId/i);
    expect(bytesAre("webp", placeholderVariant("webp").bytes)).toBe(true);
    expect(bytesAre("avif", placeholderVariant("avif").bytes)).toBe(true);
  });
});

describe("ops: Restore, Decline, Remove for good, Hold this photo", () => {
  const SECRET = "z".repeat(40);
  const saved = process.env.OPS_SESSION_SIGNING_SECRET;
  let gate: ResolvedOpsSession;
  let cookie: string;
  let auditRows: OpsAuditEntry[];

  beforeEach(async () => {
    process.env.OPS_SESSION_SIGNING_SECRET = SECRET;
    const base = inMemoryOpsAccounts();
    const operator = await base.createOperator({ displayName: "Test Ops", secretScrypt: hashOperatorSecret("river maple nine here") });
    const session = await base.insertWriteSession({ operatorId: operator.id, expiresAt: new Date(Date.now() + OPS_SESSION_MAX_AGE_SECONDS * 1000) });
    gate = { session, operator };
    cookie = (mintWriteSession({ sessionId: session.id, expiresAt: new Date(session.expiresAt) }) as { value: string }).value;
    auditRows = [];
    installOpsAccounts({ ...base, appendAudit: async (e) => void auditRows.push(e) });
  });

  afterEach(() => {
    installOpsAccounts(null);
    if (saved === undefined) delete process.env.OPS_SESSION_SIGNING_SECRET;
    else process.env.OPS_SESSION_SIGNING_SECRET = saved;
  });

  const req = (fields: Record<string, string>) =>
    new NextRequest("http://localhost/control/ops/publishing/act", {
      method: "POST",
      headers: { host: "localhost:3000", origin: "http://localhost:3000", "content-type": "application/x-www-form-urlencoded", cookie: `${OPS_SESSION_COOKIE}=${cookie}` },
      body: new URLSearchParams({ csrf: opsCsrfToken(cookie) as string, slug: SLUG, ...fields }).toString(),
    });
  const where = (res: Response) => new URL(res.headers.get("location") ?? "http://x/").pathname + new URL(res.headers.get("location") ?? "http://x/").search;
  const writeDeps = (patch: Partial<PublishWriteDeps> = {}): PublishWriteDeps => ({
    ...defaultPublishWriteDeps,
    requests: memoryTakedownRequests,
    holds: memorySitePhotoHolds,
    ownsMedia: async (_s, id) => id === M1,
    now: () => AT,
    ...patch,
  });

  async function heldRequest(): Promise<string> {
    await submitTakedown(SLUG, form({ ...person, scope: "photo", target: `/_media/${M1}/640.webp` }), deps());
    return (await memoryTakedownRequests().listForOps())[0]!.id;
  }

  it("Restore releases the hold as restored, closes the request as declined, and writes one audit row", async () => {
    const id = await heldRequest();
    const res = await applyPublishWrite(req({ action: "photo_restore", requestId: id, mediaId: M1 }), gate, writeDeps());
    expect(where(res)).toBe("/ops/work?takedown=restored");
    expect((await memorySitePhotoHolds().listForOps())[0]).toMatchObject({ mediaId: M1, outcome: "restored" });
    expect((await memoryTakedownRequests().listForOps())[0]).toMatchObject({ resolution: "declined" });
    expect(auditRows).toEqual([expect.objectContaining({ action: PUBLISH_AUDIT.photoRestore, detail: expect.objectContaining({ holdReleased: true, requestClosed: true }) })]);
    // A repeat closes nothing and writes nothing.
    expect(where(await applyPublishWrite(req({ action: "photo_restore", requestId: id, mediaId: M1 }), gate, writeDeps()))).toBe("/ops/work?takedown=nothing_open");
    expect(auditRows).toHaveLength(1);
  });

  it("Decline closes a whole-site request without taking the site down, and one a photo request with its hold", async () => {
    await submitTakedown(SLUG, form({ ...person, scope: "site" }), deps());
    const site = (await memoryTakedownRequests().listForOps())[0]!.id;
    const unpublished: string[] = [];
    const d = writeDeps({ unpublish: async (s) => (unpublished.push(s), "unpublished") });
    expect(where(await applyPublishWrite(req({ action: "takedown_decline", requestId: site }), gate, d))).toBe("/ops/work?takedown=declined");
    expect(unpublished).toEqual([]);
    const photo = await heldRequest();
    expect(where(await applyPublishWrite(req({ action: "takedown_decline", requestId: photo }), gate, d))).toBe("/ops/work?takedown=declined");
    expect((await memorySitePhotoHolds().openForTenant(SLUG)).length).toBe(0);
    expect(auditRows.map((r) => r.action)).toEqual([PUBLISH_AUDIT.decline, PUBLISH_AUDIT.decline]);
  });

  it("Hold this photo needs a reason and one of the tenant's own photos, and audits the reason", async () => {
    expect(where(await applyPublishWrite(req({ action: "photo_hold", mediaId: M1, reason: "" }), gate, writeDeps()))).toBe("/ops/media/uploads?hold=need_reason");
    expect(where(await applyPublishWrite(req({ action: "photo_hold", mediaId: M2, reason: "Email from the person shown" }), gate, writeDeps()))).toBe(
      "/ops/media/uploads?hold=not_found",
    );
    expect(where(await applyPublishWrite(req({ action: "photo_hold", mediaId: M1, reason: "Email from the person shown" }), gate, writeDeps()))).toBe(
      "/ops/media/uploads?hold=held",
    );
    expect((await memorySitePhotoHolds().openForTenant(SLUG))[0]).toMatchObject({ mediaId: M1, requestId: null });
    expect(auditRows).toEqual([expect.objectContaining({ action: PUBLISH_AUDIT.photoHold, detail: { slug: SLUG, mediaId: M1, reason: "Email from the person shown" } })]);
    expect(where(await applyPublishWrite(req({ action: "photo_hold", mediaId: M1, reason: "again" }), gate, writeDeps()))).toBe("/ops/media/uploads?hold=already");
  });

  it("Remove for good: the Work queue links to the existing withdraw, and the withdraw's last step closes the hold as removed and the request as photo_removed", async () => {
    const id = await heldRequest();
    const view = workQueue({
      now: AT,
      takedowns: await memoryTakedownRequests().listForOps(),
      openChangeRequests: [],
      doneChangeRequests: [],
      needsAttention: { groups: {} } as never,
      names: new Map(),
      stages: new Map(),
      holds: await memorySitePhotoHolds().listForOps(),
      mediaKinds: new Map([[M1, { kind: "owner" as const }]]),
    });
    const task = view.tasks.find((t) => t.key === `takedown-${id}`)!;
    expect(task.task).toBe("Take-down request: a photo (photo held)");
    expect(task.takedown).toMatchObject({ holdOpen: true, removeHref: `/ops/uploads/confirm?action=withdraw&slug=${SLUG}&id=${M1}` });
    expect(task.href).toBeNull();

    const closed = await closeRemovedHold(SLUG, M1, "operator:test", AT, { holds: memorySitePhotoHolds, requests: memoryTakedownRequests });
    expect(closed).toEqual({ released: true, requestsClosed: 1 });
    expect((await memorySitePhotoHolds().listForOps())[0]).toMatchObject({ outcome: "removed" });
    expect((await memoryTakedownRequests().listForOps())[0]).toMatchObject({ resolution: "photo_removed" });
    const after = workQueue({ ...{ now: AT, openChangeRequests: [], doneChangeRequests: [], needsAttention: { groups: {} } as never, names: new Map(), stages: new Map() }, takedowns: await memoryTakedownRequests().listForOps(), holds: await memorySitePhotoHolds().listForOps() });
    const done = after.tasks.find((t) => t.key === `takedown-${id}`)!;
    expect(done.status).toBe("Photo removed");
    expect(done.history.at(-1)?.text).toBe("Closed: the photo was removed.");
  });

  it("a manual hold is a pinned Work queue task with Restore and Remove for good, and goes overdue on Home past 1 business day", async () => {
    await memorySitePhotoHolds().hold(SLUG, { mediaId: M1, requestId: null, heldBy: "operator:test", at: new Date("2026-11-13T15:00:00.000Z") });
    const holds = await memorySitePhotoHolds().listForOps();
    const view = workQueue({
      now: AT,
      takedowns: [],
      openChangeRequests: [],
      doneChangeRequests: [],
      needsAttention: { groups: {} } as never,
      names: new Map(),
      stages: new Map(),
      holds,
      mediaKinds: new Map([[M1, { kind: "owner" as const }]]),
    });
    const task = view.tasks.find((t) => t.key === `hold-${holds[0]!.id}`)!;
    expect(task).toMatchObject({ pin: "takedown", done: false, overdue: true });
    expect(task.takedown).toMatchObject({ requestId: "", mediaId: M1, holdOpen: true, removeHref: `/ops/uploads/confirm?action=withdraw&slug=${SLUG}&id=${M1}` });
    const group = await takedownsOverdueGroup(new Date("2026-11-18T12:00:00.000Z"), async () => [], async () => holds);
    expect(group.rows[0]?.secondary).toContain("Photo held by ops, held 2026-11-13");
    // Restore with no request releases the manual hold.
    expect(where(await applyPublishWrite(req({ action: "photo_restore", mediaId: M1 }), gate, writeDeps()))).toBe("/ops/work?takedown=restored");
    expect((await memorySitePhotoHolds().openForTenant(SLUG)).length).toBe(0);
  });

  it("the Home overdue line shows its date in Eastern and marks a held photo", async () => {
    // Received Friday 9 PM ET (01:00Z Saturday): the UTC date would say Saturday.
    await submitTakedown(SLUG, form({ ...person, scope: "photo", target: `/_media/${M1}/640.webp` }), deps({ now: new Date("2026-11-14T02:00:00.000Z") }));
    const group = await takedownsOverdueGroup(new Date("2026-11-18T12:00:00.000Z"), () => memoryTakedownRequests().listForOps(), () => memorySitePhotoHolds().listForOps());
    expect(group.rows[0]?.secondary).toBe(
      "Take-down request from the owner, received 2026-11-13: the notice promises removal within 1 business day. (photo held)",
    );
  });
});

describe("billing", () => {
  it("is untouched: the webhook still asks only openCountForTenant, which counts whole-site requests only", () => {
    const webhook = readFileSync(join(process.cwd(), "src/app/_lib/billing/webhook.ts"), "utf8");
    expect(webhook).toContain("return takedownStore().openCountForTenant(slug);");
    expect(webhook).not.toMatch(/sitePhotoHolds|heldMediaIds|\.scope\b|takedown\/holds/);
  });

  it("an open photo request does not hold a billing resume; a whole-site one does", async () => {
    const t = inMemorySitePhotoHolds();
    expect(t.count()).toBe(0);
    await submitTakedown(SLUG, form({ ...person, scope: "photo", target: `/_media/${M1}/640.webp` }), deps());
    expect(await memoryTakedownRequests().openCountForTenant(SLUG)).toBe(0);
    await submitTakedown(SLUG, form({ ...person, scope: "site" }), deps());
    expect(await memoryTakedownRequests().openCountForTenant(SLUG)).toBe(1);
  });
});
