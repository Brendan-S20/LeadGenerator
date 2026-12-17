import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setProviders } from "@/lib/providers";
import { fakeModelProvider } from "@/lib/providers/models/fake";
import { fakeOwnerGallery } from "@/lib/providers/db/owner-gallery-fake";
import { BusinessFacts } from "@/lib/schemas/site";
import { parseFixtureProof } from "@/lib/pipeline/fixture-proof";

// G1, issue #133 (the compliance review of #66, finding 1): a photo that
// shows only through the owner's gallery and is then withdrawn or loses its
// grant writes its site_photos action_log row and is told in the B5 removal
// email, with the pair line for its partner, as a served photo is. Unit proof
// on the read (`./takedown.ts`) over the gallery test world, then end to end
// through `runPhotoLinkCli --withdraw`, the promote, the files store and the
// dev outbox the transactional fake writes, as `photos/withdraw.test.ts`
// proves the served path. Synthetic images only; the files backend is pinned
// before any store loads.
const pinnedBackend = vi.hoisted(() => {
  const previous = process.env.DATA_BACKEND;
  process.env.DATA_BACKEND = "files";
  return previous;
});
afterAll(() => {
  if (pinnedBackend === undefined) delete process.env.DATA_BACKEND;
  else process.env.DATA_BACKEND = pinnedBackend;
});

const { requestSite } = await import("@/app/_lib/sites/generate");
const store = await import("@/app/_lib/sites/store");
const { runPhotoLinkCli } = await import("@/app/_lib/photos/cli");
const { transactionalPhotoEmailSender } = await import("@/app/_lib/photos/email");
const { PAIR_PARTNER_LINES, PHOTOS_TAKEDOWN_LINE, REAL_OWNER_LINK_CONDITIONS, realOwnerConditionsMet } = await import("@/app/_lib/photos/copy");
const { promoteOwnerPhotos } = await import("@/app/_lib/photos/promote");
const { photoWorld, sendOwnerPhotos } = await import("@/app/_lib/photos/testing");
const { galleryShowingIds, galleryTakedowns } = await import("./takedown");
const { galleryWorld } = await import("./testing");
type GalleryLedgerReads = import("./takedown").GalleryLedgerReads;
type PromoteDeps = import("@/app/_lib/photos/promote").PromoteDeps;
type PhotoLinkCliDeps = import("@/app/_lib/photos/cli").PhotoLinkCliDeps;
type PhotoEmailSender = import("@/app/_lib/photos/email").PhotoEmailSender;
type PhotoWorld = import("@/app/_lib/photos/testing").PhotoWorld;
type OutboxRecord = import("@/lib/providers/email/outbox").OutboxRecord;
type OwnerGalleryTable = import("@/lib/providers/db/types").OwnerGalleryTable;
type SitePhotoActionRow = import("@/app/_lib/photos/review-tables").SitePhotoActionRow;

const VANDENBERG = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");
const SLUG = "alpha-roofing";
const OPERATOR = "Brendan Operator";
const REPLY_TO = "photos@northlight.test";
const OWNER = "owner@alpha-roofing.test";
/** A caption the confirmed record carries, so the pair draws. */
const CAPTION = "Storm damage, two slopes replaced";
const GROWTH = { state: "active" as const, tier: "growth" as const };

// ------------------------------------------------------------------ the flag

describe("G1: the flag is on in code, with U2 and U7", () => {
  it("g1GalleryTakedownLedger stays true; U2 and U7 are true on the delivered proof (#66), so the real-owner gate is open", () => {
    expect(REAL_OWNER_LINK_CONDITIONS.g1GalleryTakedownLedger).toBe(true);
    expect(REAL_OWNER_LINK_CONDITIONS.u2WatchedReplyTo).toBe(true);
    expect(REAL_OWNER_LINK_CONDITIONS.u7RecommendedLinkEmail).toBe(true);
    expect(realOwnerConditionsMet()).toBe(true);
  });
});

// ------------------------------------------------------------- unit: the read

describe("G1 unit: which gallery photos an ask took down", () => {
  const FACTS = BusinessFacts.parse({
    tenantId: "00000000-0000-4000-8000-0000000000aa",
    legalName: "Test Roofing LLC",
    displayName: "Test Roofing",
    phone: "(517) 555-0100",
    city: "Okemos",
    services: [{ name: "Roof replacement" }],
    gallery: [{ caption: CAPTION, town: "Haslett", date: "June 2026" }],
  });
  const UNIT_SLUG = "test-roofing";
  const AT = new Date("2026-10-29T12:00:00.000Z");

  async function setup(sub: { state: "active" | "canceled"; tier: "growth" | "foundation" } = GROWTH) {
    const world = galleryWorld();
    const before = world.photo(UNIT_SLUG, "job1_before");
    const after = world.photo(UNIT_SLUG, "job1_after");
    await world.store.add(UNIT_SLUG, { beforeMediaId: before, afterMediaId: after, caption: CAPTION, setBy: "acct_test", at: AT });
    const reads: GalleryLedgerReads = {
      store: world.store,
      tables: world.tables,
      subscription: async () => sub,
      record: async () => ({ facts: FACTS, packId: "trades_replacement" }),
      now: () => AT,
    };
    return { world, before, after, reads };
  }
  const logged = (removed: string[], at = "2026-10-30T00:00:00.000Z"): SitePhotoActionRow =>
    ({ id: "r1", action: "site_photos.promote", payload: { siteRef: "v1", added: [], removed }, performedAt: at, notifiedAt: null }) as unknown as SitePhotoActionRow;

  it("a showing pair with nothing asked: nothing to log, both ids showing", async () => {
    const { before, after, reads } = await setup();
    expect(await galleryTakedowns(UNIT_SLUG, new Set(), [], reads)).toEqual({ removed: [], pairPartners: [] });
    expect([...(await galleryShowingIds(UNIT_SLUG, reads))].sort()).toEqual([before, after].sort());
  });

  it("the before half withdrawn: it is removed as asked, the after is removed as its pair partner", async () => {
    const { world, before, after, reads } = await setup();
    world.withdraw(before);
    expect(await galleryTakedowns(UNIT_SLUG, new Set(), [], reads)).toEqual({ removed: [before, after].sort(), pairPartners: [{ removed: after, because: before }] });
    expect(await galleryShowingIds(UNIT_SLUG, reads)).toEqual(new Set());
  });

  it("the after half's grant revoked: grant loss reads the same as a withdraw", async () => {
    const { world, before, after, reads } = await setup();
    world.revoke(after);
    expect(await galleryTakedowns(UNIT_SLUG, new Set(), [], reads)).toEqual({ removed: [before, after].sort(), pairPartners: [{ removed: before, because: after }] });
  });

  it("both halves withdrawn: both removed as asked, no partner", async () => {
    const { world, before, after, reads } = await setup();
    world.withdraw(before);
    world.withdraw(after);
    expect(await galleryTakedowns(UNIT_SLUG, new Set(), [], reads)).toEqual({ removed: [before, after].sort(), pairPartners: [] });
  });

  it("an id already logged since the pair was made is not logged twice; one logged before the pair was made still is", async () => {
    const { world, before, after, reads } = await setup();
    world.withdraw(before);
    expect(await galleryTakedowns(UNIT_SLUG, new Set(), [logged([before, after])], reads)).toEqual({ removed: [], pairPartners: [] });
    expect(await galleryTakedowns(UNIT_SLUG, new Set(), [logged([after], "2026-10-01T00:00:00.000Z")], reads)).toEqual({
      removed: [before, after].sort(),
      pairPartners: [{ removed: after, because: before }],
    });
  });

  it("an id the served version carries is the promote's to log, so it is left out; its gallery partner is still logged", async () => {
    const { world, before, after, reads } = await setup();
    world.withdraw(before);
    expect(await galleryTakedowns(UNIT_SLUG, new Set([before]), [], reads)).toEqual({ removed: [after], pairPartners: [{ removed: after, because: before }] });
  });

  it("a pair that was not drawing for another reason writes nothing: plan without the gallery, caption off the record, a half rejected", async () => {
    const lapsed = await setup({ state: "active", tier: "foundation" });
    lapsed.world.withdraw(lapsed.before);
    expect(await galleryTakedowns(UNIT_SLUG, new Set(), [], lapsed.reads)).toEqual({ removed: [], pairPartners: [] });

    const captioned = await setup();
    const [pair] = await captioned.world.store.list(UNIT_SLUG);
    await captioned.world.store.setCaption(UNIT_SLUG, pair!.id, "Lifetime warranty on this roof", { setBy: "acct_test", at: AT });
    captioned.world.withdraw(captioned.before);
    expect(await galleryTakedowns(UNIT_SLUG, new Set(), [], captioned.reads)).toEqual({ removed: [], pairPartners: [] });

    const rejected = galleryWorld();
    const b = rejected.photo(UNIT_SLUG, "job1_before");
    const a = rejected.photo(UNIT_SLUG, "job1_after", { status: "rejected" });
    await rejected.store.add(UNIT_SLUG, { beforeMediaId: b, afterMediaId: a, caption: CAPTION, setBy: "acct_test", at: AT });
    rejected.withdraw(b);
    const reads = { ...(await setup()).reads, store: rejected.store, tables: rejected.tables };
    expect(await galleryTakedowns(UNIT_SLUG, new Set(), [], reads)).toEqual({ removed: [], pairPartners: [] });
  });

  it("a photo in no pair is not the gallery's: withdrawing it logs nothing here", async () => {
    const { world, reads } = await setup();
    const loose = world.photo(UNIT_SLUG, "job2_before");
    world.withdraw(loose);
    expect(await galleryTakedowns(UNIT_SLUG, new Set(), [], reads)).toEqual({ removed: [], pairPartners: [] });
  });
});

// --------------------------------------------- end to end: withdraw, ledger, email

let dir: string;
let outboxDir: string;
let roots: import("@/app/_lib/sites/store").StoreRoots;
let world: PhotoWorld;
let gallery: OwnerGalleryTable;
let out: string[];
let err: string[];
const io = { out: (l: string) => out.push(l), err: (l: string) => err.push(l) };

function providersWith(models: import("@/lib/providers/types").ModelProvider): void {
  setProviders({ models, places: null as never, gbp: null as never, domains: null as never, email: null as never, outbound: null as never });
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "northlight-gallery-takedown-"));
  outboxDir = join(dir, "outbox");
  roots = { prospectsRoot: join(dir, "prospects"), sitesRoot: join(dir, "sites") };
  world = photoWorld();
  gallery = fakeOwnerGallery({ tenantOrThrow: (_op, slug) => ({ id: slug }), tenantBySlug: (slug) => ({ id: slug }), slugOf: (id) => id }).ownerGallery;
  out = [];
  err = [];
  const facts = BusinessFacts.parse(JSON.parse(readFileSync(join(VANDENBERG, "facts.json"), "utf8")) as unknown);
  const proofFile = join(VANDENBERG, "proof.json");
  await store.saveProspect({ slug: SLUG, facts, proof: parseFixtureProof(readFileSync(proofFile, "utf8"), proofFile) }, roots);
  providersWith(fakeModelProvider(VANDENBERG));
  const outcome = await requestSite(SLUG, { roots, stockPort: null, timeoutMs: 10_000 });
  if (outcome.status !== "ready") throw new Error(`generation did not finish: ${outcome.status}`);
  providersWith({
    async structured() {
      throw new Error("a model was called during a gallery takedown");
    },
  });
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const outboxSender = (): PhotoEmailSender => transactionalPhotoEmailSender({ NORTHLIGHT_OUTBOX_DIR: outboxDir })!;

function galleryReads(): GalleryLedgerReads {
  return {
    store: gallery,
    tables: world.tables,
    subscription: async () => GROWTH,
    record: async (slug) => {
      const p = await store.loadProspect(slug, roots);
      return p ? { facts: p.facts, packId: "trades_replacement" } : null;
    },
    now: () => world.now,
  };
}

function promoteDeps(email: PhotoEmailSender | null): PromoteDeps {
  return {
    tables: world.tables,
    review: world.review,
    bytes: world.bytes,
    sites: {
      readServed: (slug) => store.readServedSite(slug, roots),
      promote: (slug, args) => store.promoteServedSite(slug, args, roots),
      recordFailure: (slug, failure) => store.recordPromoteFailure(slug, failure, roots),
    },
    prospect: (slug) => store.loadProspect(slug, roots),
    recipient: async () => OWNER,
    siteLink: async (slug) => `https://${slug}.customerready.app/?k=v1.test`,
    email,
    replyTo: REPLY_TO,
    gallery: {
      takedowns: (slug, served, logged) => galleryTakedowns(slug, served, logged, galleryReads()),
      showing: (slug) => galleryShowingIds(slug, galleryReads()),
    },
    now: () => world.now,
  };
}

function cli(email: PhotoEmailSender | null): PhotoLinkCliDeps {
  return {
    backend: "files",
    env: {},
    tables: () => world.tables,
    tenant: world.tenant,
    bytes: () => world.bytesStore,
    review: () => world.review,
    reviewBytes: () => world.bytes,
    promote: () => promoteDeps(email),
    now: () => world.now,
  };
}

const run = (argv: string[]) => runPhotoLinkCli([SLUG, ...argv], io, cli(outboxSender()));
const withdraw = (ids: string[]) => run(["--withdraw", ...ids, "--operator", OPERATOR]);
const outbox = (): OutboxRecord[] =>
  existsSync(outboxDir)
    ? readdirSync(outboxDir)
        .sort()
        .map((f) => JSON.parse(readFileSync(join(outboxDir, f), "utf8")) as OutboxRecord)
    : [];
const ledger = () => world.review.siteActions.listBySlug(SLUG);
const servedPagesText = async () => JSON.stringify((await store.readServedSite(SLUG, roots))!.pages);

/**
 * The served pair (job 1) put up through the CLI approve, then a second job's
 * pair approved the same way, which the promote does not place (the served
 * pair keeps its place, one pair in v1), so it shows only through the owner's
 * gallery once the owner pairs it.
 */
async function galleryOnlyPair(
  opts: { separateGrants?: boolean } = {},
): Promise<{ before: string; after: string; servedBefore: string; servedAfter: string; grantId: string }> {
  const first = await sendOwnerPhotos(world, SLUG, ["job1_before", "job1_after"]);
  expect(await run(["--approve", ...Object.values(first.ids), "--operator", OPERATOR])).toBe(0);
  // One link, so one grant, unless told otherwise: then each half under its own link and grant.
  const sends = opts.separateGrants
    ? [await sendOwnerPhotos(world, SLUG, ["job2_before"]), await sendOwnerPhotos(world, SLUG, ["job2_after"])]
    : [await sendOwnerPhotos(world, SLUG, ["job2_before", "job2_after"])];
  const second = { ids: Object.assign({}, ...sends.map((x) => x.ids)) as Record<string, string>, grantId: sends[0]!.grantId };
  expect(await run(["--approve", ...Object.values(second.ids), "--operator", OPERATOR])).toBe(0);
  const before = second.ids.job2_before!;
  const after = second.ids.job2_after!;
  const text = await servedPagesText();
  expect(text).toContain(`/_media/${first.ids.job1_before}/`);
  expect(text).not.toContain(before);
  expect(text).not.toContain(after);
  await gallery.add(SLUG, { beforeMediaId: before, afterMediaId: after, caption: CAPTION, setBy: "acct_test", at: world.now });
  expect(await galleryShowingIds(SLUG, galleryReads())).toEqual(new Set([before, after]));
  out = [];
  err = [];
  return { before, after, servedBefore: first.ids.job1_before!, servedAfter: first.ids.job1_after!, grantId: second.grantId };
}

// Each test puts two photo pairs up through the real CLI approve and promote, 4.4 to 5.3s on the CI runner:
// too close to vitest's default 5s limit, so the group carries its own.
describe("G1 end to end: a gallery-only photo withdrawn is logged and told as a served one is", { timeout: 30_000 }, () => {
  it("one half withdrawn (the before): rows name both media ids on the grant, the partner as a pair partner; one B5 email, 2 off, with the before pair line", async () => {
    const { before, after, servedBefore, servedAfter, grantId } = await galleryOnlyPair();
    const ledgerBefore = await ledger();
    const mailBefore = outbox().length;
    const refBefore = (await store.readServedSite(SLUG, roots))!.ref;

    expect(await withdraw([before])).toBe(0);

    // The served version is untouched: the gallery is drawn per request.
    const served = (await store.readServedSite(SLUG, roots))!;
    expect(served.ref).toBe(refBefore);
    expect(JSON.stringify(served.pages)).toContain(`/_media/${servedBefore}/`);
    expect(await galleryShowingIds(SLUG, galleryReads())).toEqual(new Set());

    // The same action_log shape a served removal writes, on the grant in force.
    const fresh = (await ledger()).filter((r) => !ledgerBefore.some((b) => b.id === r.id));
    expect(fresh).toHaveLength(1);
    expect(fresh[0]).toMatchObject({
      class: "site_photos",
      action: "site_photos.promote",
      consentGrantId: grantId,
      target: `site:${refBefore}`,
      payload: { siteRef: refBefore, added: [], removed: [before, after].sort(), pairPartners: [{ removed: after, because: before }] },
      performedAt: world.now.toISOString(),
      notifiedAt: world.now.toISOString(),
    });
    for (const id of [servedBefore, servedAfter]) expect(JSON.stringify(fresh[0]!.payload)).not.toContain(id);

    // The B5 removal email, one message, with the pair line for the kept after.
    const mail = outbox().slice(mailBefore);
    expect(mail).toHaveLength(1);
    expect(mail[0]).toMatchObject({ to: OWNER, replyTo: REPLY_TO, template: "photos_up" });
    expect(mail[0]!.data).toMatchObject({ added: 0, removed: 2, subject: "2 photos are off your site" });
    const text = (mail[0]!.data as { text: string }).text;
    expect(text).toContain(PAIR_PARTNER_LINES.before);
    expect(text).not.toContain(PAIR_PARTNER_LINES.after);
    expect(text).toContain(PHOTOS_TAKEDOWN_LINE);
    expect(out).toContain("notified  the owner by email; 1 action_log row stamped notified_at");
  });

  it("one half withdrawn (the after): the before is counted off as its partner, and the after pair line is the one sent", async () => {
    const { before, after } = await galleryOnlyPair();
    const ledgerBefore = await ledger();
    const mailBefore = outbox().length;

    expect(await withdraw([after])).toBe(0);

    const fresh = (await ledger()).filter((r) => !ledgerBefore.some((b) => b.id === r.id));
    expect(fresh.map((r) => r.payload)).toEqual([
      expect.objectContaining({ added: [], removed: [before, after].sort(), pairPartners: [{ removed: before, because: after }] }),
    ]);
    const mail = outbox().slice(mailBefore);
    expect(mail).toHaveLength(1);
    expect(mail[0]!.data).toMatchObject({ added: 0, removed: 2 });
    expect((mail[0]!.data as { text: string }).text).toContain(PAIR_PARTNER_LINES.after);
  });

  it("the whole pair withdrawn: rows name both media ids as asked; the email counts 2 off and carries no pair line, because no half was kept", async () => {
    const { before, after } = await galleryOnlyPair();
    const ledgerBefore = await ledger();
    const mailBefore = outbox().length;

    expect(await withdraw([before, after])).toBe(0);

    const fresh = (await ledger()).filter((r) => !ledgerBefore.some((b) => b.id === r.id));
    expect(fresh.map((r) => r.payload)).toEqual([{ siteRef: expect.any(String), added: [], removed: [before, after].sort() }]);
    const mail = outbox().slice(mailBefore);
    expect(mail).toHaveLength(1);
    expect(mail[0]!.data).toMatchObject({ added: 0, removed: 2 });
    const text = (mail[0]!.data as { text: string }).text;
    expect(text).not.toContain(PAIR_PARTNER_LINES.before);
    expect(text).not.toContain(PAIR_PARTNER_LINES.after);
  });

  it("a rerun of the withdraw, and a later promote, write nothing twice and send no second email", async () => {
    const { before } = await galleryOnlyPair();
    expect(await withdraw([before])).toBe(0);
    const rows = await ledger();
    const mail = outbox().length;
    expect(await withdraw([before])).toBe(0);
    expect((await promoteOwnerPhotos(SLUG, promoteDeps(outboxSender()))).kind).toBe("unchanged");
    expect(await ledger()).toEqual(rows);
    expect(outbox()).toHaveLength(mail);
  });

  it("grant loss: a gallery half whose own grant is revoked is logged and told on the next promote, with its partner on its own grant", async () => {
    const { before, after } = await galleryOnlyPair({ separateGrants: true });
    const ledgerBefore = await ledger();
    const mailBefore = outbox().length;
    const grantOfAfter = world.state.media.find((m) => m.id === after)!.consentGrantId;
    const grantRow = world.state.grants.find((g) => g.id === grantOfAfter)!;
    (grantRow as { revokedAt: string | null }).revokedAt = world.now.toISOString();

    const outcome = await promoteOwnerPhotos(SLUG, promoteDeps(outboxSender()));
    expect(outcome.kind).toBe("unchanged");

    // Two grants, so two rows, as a served removal groups them: each id on the grant it was sent under.
    const fresh = (await ledger()).filter((r) => !ledgerBefore.some((b) => b.id === r.id));
    const grantOfBefore = world.state.media.find((m) => m.id === before)!.consentGrantId;
    expect(grantOfBefore).not.toBe(grantOfAfter);
    expect(fresh).toHaveLength(2);
    expect(fresh.find((r) => r.consentGrantId === grantOfAfter)!.payload).toEqual(expect.objectContaining({ added: [], removed: [after] }));
    expect(fresh.find((r) => r.consentGrantId === grantOfBefore)!.payload).toEqual(
      expect.objectContaining({ added: [], removed: [before], pairPartners: [{ removed: before, because: after }] }),
    );
    expect(fresh.every((r) => r.notifiedAt === world.now.toISOString())).toBe(true);
    const mail = outbox().slice(mailBefore);
    expect(mail).toHaveLength(1);
    expect(mail[0]!.data).toMatchObject({ added: 0, removed: 2 });
    expect((mail[0]!.data as { text: string }).text).toContain(PAIR_PARTNER_LINES.after);
  });

  it("a promote that refuses past the preflight still tells the owner about the gallery takedown it logged", async () => {
    const { before, after } = await galleryOnlyPair();
    const mailBefore = outbox().length;
    // Facts edited since the served version: a rebuild is refused, the gallery takedown is still true.
    const prospect = (await store.loadProspect(SLUG, roots))!;
    await store.saveProspect({ ...prospect, facts: { ...prospect.facts, phone: "(313) 555-0199" } }, roots);
    world.state.media = world.state.media.map((m) => (m.id === before ? { ...m, reviewStatus: "withdrawn" as const } : m));

    const outcome = await promoteOwnerPhotos(SLUG, promoteDeps(outboxSender()));
    expect(outcome).toMatchObject({ kind: "refused", reason: "inputs_changed", notify: { rows: 1, notified: true } });
    const mail = outbox().slice(mailBefore);
    expect(mail).toHaveLength(1);
    expect(mail[0]!.data).toMatchObject({ added: 0, removed: 2 });
    expect((await ledger()).some((r) => JSON.stringify(r.payload).includes(after))).toBe(true);
  });

  it("without a sender the rows are still written, unnotified for INV-2's alert, and nothing is sent", async () => {
    const { before, after } = await galleryOnlyPair();
    const ledgerBefore = await ledger();
    world.state.media = world.state.media.map((m) => (m.id === before ? { ...m, reviewStatus: "withdrawn" as const } : m));
    const outcome = await promoteOwnerPhotos(SLUG, promoteDeps(null));
    expect(outcome).toMatchObject({ kind: "refused", reason: "no_email_sender" });
    const fresh = (await ledger()).filter((r) => !ledgerBefore.some((b) => b.id === r.id));
    expect(fresh).toHaveLength(1);
    expect(fresh[0]).toMatchObject({ notifiedAt: null, payload: expect.objectContaining({ removed: [before, after].sort() }) });
  });
});
