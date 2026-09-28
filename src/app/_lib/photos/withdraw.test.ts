import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setProviders } from "@/lib/providers";
import { fakeModelProvider } from "@/lib/providers/models/fake";
import { BusinessFacts } from "@/lib/schemas/site";
import { parseFixtureProof } from "@/lib/pipeline/fixture-proof";

// Slice B review condition B4 (docs/03, INV-14 status): a withdraw of an
// approved photo finishes the takedown in the same CLI run, as approve runs
// the promote. End to end through `runPhotoLinkCli`, the served site on the
// files store, and the dev outbox the transactional fake writes. Synthetic
// images only. The files backend is pinned before any store loads, as in
// promote.test.ts.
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
const { runPhotoLinkCli } = await import("./cli");
const { transactionalPhotoEmailSender } = await import("./email");
const { ownerLedgerMissing, ownerVariantReadable, pendingChange, promoteOwnerPhotos } = await import("./promote");
const { PAIR_PARTNER_LINES, PHOTOS_TAKEDOWN_LINE } = await import("./copy");
const { approvePhotos } = await import("./review");
const { photoWorld, sendOwnerPhotos } = await import("./testing");
type PromoteDeps = import("./promote").PromoteDeps;
type PhotoLinkCliDeps = import("./cli").PhotoLinkCliDeps;
type PhotoEmailSender = import("./email").PhotoEmailSender;
type PhotoWorld = import("./testing").PhotoWorld;
type OutboxRecord = import("@/lib/providers/email/outbox").OutboxRecord;

const VANDENBERG = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");
const SLUG = "alpha-roofing";
const OPERATOR = "Brendan Operator";
const REPLY_TO = "photos@northlight.test";
const OWNER = "owner@alpha-roofing.test";

let dir: string;
let outboxDir: string;
let roots: import("@/app/_lib/sites/store").StoreRoots;
let world: PhotoWorld;
let modelCalls: number;
let out: string[];
let err: string[];
const io = { out: (l: string) => out.push(l), err: (l: string) => err.push(l) };

function providersWith(models: import("@/lib/providers/types").ModelProvider): void {
  setProviders({ models, places: null as never, gbp: null as never, domains: null as never, email: null as never, outbound: null as never });
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "northlight-withdraw-"));
  outboxDir = join(dir, "outbox");
  roots = { prospectsRoot: join(dir, "prospects"), sitesRoot: join(dir, "sites") };
  world = photoWorld();
  out = [];
  err = [];
  const facts = BusinessFacts.parse(JSON.parse(readFileSync(join(VANDENBERG, "facts.json"), "utf8")) as unknown);
  const proofFile = join(VANDENBERG, "proof.json");
  await store.saveProspect({ slug: SLUG, facts, proof: parseFixtureProof(readFileSync(proofFile, "utf8"), proofFile) }, roots);
  providersWith(fakeModelProvider(VANDENBERG));
  const outcome = await requestSite(SLUG, { roots, stockPort: null, timeoutMs: 10_000 });
  if (outcome.status !== "ready") throw new Error(`generation did not finish: ${outcome.status}`);
  modelCalls = 0;
  providersWith({
    async structured() {
      modelCalls += 1;
      throw new Error("a model was called during a withdraw");
    },
  });
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** The real transactional selection: the outbox fake in files mode, null under DATA_BACKEND=postgres. */
function outboxSender(env: Record<string, string> = {}): PhotoEmailSender | null {
  return transactionalPhotoEmailSender({ NORTHLIGHT_OUTBOX_DIR: outboxDir, ...env });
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
    now: () => world.now,
  };
}

function cli(email: PhotoEmailSender | null, backend: "files" | "postgres" = "files"): PhotoLinkCliDeps {
  return {
    backend,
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

const run = (argv: string[], deps: PhotoLinkCliDeps) => runPhotoLinkCli([SLUG, ...argv], io, deps);
const siteDir = () => join(roots.sitesRoot, SLUG);
const digestOfSite = () =>
  createHash("sha256")
    .update(readFileSync(join(siteDir(), "pages.json")))
    .update(readFileSync(join(siteDir(), "generation.json")))
    .digest("hex");
const outbox = (): OutboxRecord[] =>
  existsSync(outboxDir)
    ? readdirSync(outboxDir)
        .sort()
        .map((f) => JSON.parse(readFileSync(join(outboxDir, f), "utf8")) as OutboxRecord)
    : [];
const servedPagesText = async () => JSON.stringify((await store.readServedSite(SLUG, roots))!.pages);
const withdraw = (ids: string[], deps: PhotoLinkCliDeps) => run(["--withdraw", ...ids, "--operator", OPERATOR], deps);

/** Photos sent and approved through the CLI, so the approve's promote serves them. */
async function served(slots: string[]): Promise<{ ids: Record<string, string>; grantId: string }> {
  const sentPhotos = await sendOwnerPhotos(world, SLUG, slots);
  expect(await run(["--approve", ...Object.values(sentPhotos.ids), "--operator", OPERATOR], cli(outboxSender()))).toBe(0);
  const text = await servedPagesText();
  for (const id of Object.values(sentPhotos.ids)) expect(text).toContain(`/_media/${id}/`);
  out = [];
  err = [];
  return sentPhotos;
}

describe("B4: a withdraw of a served photo finishes the takedown in the same run", () => {
  it("the rebuilt site drops the frame, one action_log row per grant records the removal, and the removal email is in the outbox with notified_at stamped after the send", async () => {
    // Two links, so two grants: the crew photo under the first, a job pair under the second.
    const first = await served(["crew"]);
    const second = await served(["job1_before", "job1_after"]);
    const crew = first.ids.crew!;
    const pair = [second.ids.job1_before!, second.ids.job1_after!].sort();
    expect(first.grantId).not.toBe(second.grantId);
    const ledgerBefore = await world.review.siteActions.listBySlug(SLUG);
    const outboxBefore = outbox().length;
    const refBefore = (await store.readServedSite(SLUG, roots))!.ref;

    // The real outbox sender, observed: while it sends, no row of this
    // promote has notified_at yet (INV-2: stamped when the email is handed over).
    const real = outboxSender()!;
    const unstampedAtSend: (string | null)[][] = [];
    const observed: PhotoEmailSender = {
      async send(message) {
        const fresh = (await world.review.siteActions.listBySlug(SLUG)).filter((r) => !ledgerBefore.some((b) => b.id === r.id));
        unstampedAtSend.push(fresh.map((r) => r.notifiedAt));
        await real.send(message);
      },
    };

    expect(await withdraw([crew, ...pair], cli(observed))).toBe(0);

    // The takedown: bytes gone, rows withdrawn with the operator's name.
    for (const id of [crew, ...pair]) {
      const row = world.state.media.find((m) => m.id === id)!;
      expect(row).toMatchObject({ reviewStatus: "withdrawn", reviewedBy: OPERATOR });
      expect(world.bytes.get(row.storagePath)).toBeNull();
    }
    // The frame is gone from every page of a new served version.
    const after = await store.readServedSite(SLUG, roots);
    expect(after!.ref).not.toBe(refBefore);
    expect(after!.generation).toMatchObject({ channel: "promote", qa: { passed: true } });
    const text = JSON.stringify(after!.pages);
    for (const id of [crew, ...pair]) expect(text).not.toContain(id);
    expect(Object.values(after!.inputs!.ownerPhotos)).toEqual([]);
    expect(modelCalls).toBe(0);

    // One row per grant in force, class site_photos, naming the removal.
    const fresh = (await world.review.siteActions.listBySlug(SLUG)).filter((r) => !ledgerBefore.some((b) => b.id === r.id));
    expect(fresh).toHaveLength(2);
    expect(fresh.map((r) => r.consentGrantId).sort()).toEqual([first.grantId, second.grantId].sort());
    for (const row of fresh) {
      const removed = row.consentGrantId === first.grantId ? [crew] : pair;
      expect(row).toMatchObject({
        class: "site_photos",
        action: "site_photos.promote",
        target: `site:${after!.ref}`,
        payload: { siteRef: after!.ref, added: [], removed },
        notifiedAt: world.now.toISOString(),
      });
    }
    expect(unstampedAtSend).toEqual([[null, null]]);

    // The removal email, one message, in the dev outbox.
    const mail = outbox();
    expect(mail).toHaveLength(outboxBefore + 1);
    const removals = mail.filter((m) => (m.data as { removed: number }).removed > 0);
    expect(removals).toHaveLength(1);
    const removal = removals[0]!;
    expect(removal).toMatchObject({ to: OWNER, replyTo: REPLY_TO, template: "photos_up", marker: "TEST" });
    expect(removal.data).toMatchObject({ added: 0, removed: 3, subject: "3 photos are off your site" });
    expect((removal.data as { text: string }).text.split("\n\n")[0]).toBe("Hi, 3 of your photos are off Vandenberg Roofing's site now:");

    expect(out[0]).toBe("withdrawn 3 photos: stored objects removed, rows marked withdrawn");
    expect(out).toContain(`promoted  ${SLUG}: 0 photos put up, 3 taken down; the new version is served`);
    expect(out).toContain("notified  the owner by email; 2 action_log rows stamped notified_at");
  });

  it("B1 holds: only the withdrawn photo comes down, the other served photos keep their place", async () => {
    const { ids } = await served(["crew", "job1_before", "job1_after"]);
    const ledger = await world.review.siteActions.listBySlug(SLUG);
    expect(await withdraw([ids.crew!], cli(outboxSender()))).toBe(0);
    const text = await servedPagesText();
    expect(text).not.toContain(ids.crew!);
    expect(text).toContain(`/_media/${ids.job1_before}/`);
    expect(text).toContain(`/_media/${ids.job1_after}/`);
    const fresh = (await world.review.siteActions.listBySlug(SLUG)).filter((r) => !ledger.some((b) => b.id === r.id));
    expect(fresh.map((r) => r.payload)).toEqual([expect.objectContaining({ added: [], removed: [ids.crew] })]);
  });

  it("a rerun of the withdraw finishes nothing twice: the photo is already off, no second row, no second email", async () => {
    const { ids } = await served(["crew"]);
    expect(await withdraw([ids.crew!], cli(outboxSender()))).toBe(0);
    const ledger = await world.review.siteActions.listBySlug(SLUG);
    const mail = outbox().length;
    out = [];
    expect(await withdraw([ids.crew!], cli(outboxSender()))).toBe(0);
    expect(out[0]).toBe("already   1 photo withdrawn (stored objects removed again)");
    expect(await world.review.siteActions.listBySlug(SLUG)).toEqual(ledger);
    expect(outbox()).toHaveLength(mail);
  });
});

describe("B4: what a withdraw leaves when the promote cannot run", () => {
  it("postgres mode without a transactional sender: the promote refuses no_email_sender and writes nothing; the withdrawal stands, and a rerun with a sender finishes", async () => {
    const { ids } = await served(["crew"]);
    const crew = ids.crew!;
    const before = digestOfSite();
    const ledger = await world.review.siteActions.listBySlug(SLUG);
    const mail = outbox().length;
    const noSender = outboxSender({ DATA_BACKEND: "postgres" });
    expect(noSender).toBeNull();

    expect(await withdraw([crew], cli(noSender, "postgres"))).toBe(3);

    // Nothing of the promote: no new version, no ledger row, no email, no failure record.
    expect(digestOfSite()).toBe(before);
    expect(existsSync(join(siteDir(), "promote-failure.json"))).toBe(false);
    expect(await world.review.siteActions.listBySlug(SLUG)).toEqual(ledger);
    expect(outbox()).toHaveLength(mail);
    // The withdrawal itself stands: the owner asked, and the media route refuses a withdrawn row.
    const row = world.state.media.find((m) => m.id === crew)!;
    expect(row.reviewStatus).toBe("withdrawn");
    expect(world.bytes.get(row.storagePath)).toBeNull();
    expect(out.join("\n")).toContain("not done  the served site was not rebuilt: No transactional sender carries the photos-up email");
    expect(out.join("\n")).toContain("Re-run --withdraw to finish.");

    out = [];
    expect(await withdraw([crew], cli(outboxSender()))).toBe(0);
    expect(await servedPagesText()).not.toContain(crew);
    const fresh = (await world.review.siteActions.listBySlug(SLUG)).filter((r) => !ledger.some((b) => b.id === r.id));
    expect(fresh).toHaveLength(1);
    expect(fresh[0]).toMatchObject({ payload: { added: [], removed: [crew] }, notifiedAt: world.now.toISOString() });
    expect(outbox().filter((m) => (m.data as { removed: number }).removed > 0).map((m) => m.data)).toEqual([
      expect.objectContaining({ added: 0, removed: 1, subject: "1 photo is off your site" }),
    ]);
  });

  it("a QA-gate fail leaves the served site untouched, records the failure beside it, writes no ledger row and sends nothing; the rerun after the fix promotes", async () => {
    const { ids } = await served(["crew"]);
    const inputsFile = join(siteDir(), "inputs.json");
    const original = readFileSync(inputsFile, "utf8");
    const planted = JSON.parse(original) as { pages: { sections: { heading?: string }[] }[] };
    planted.pages[0]!.sections[0]!.heading = `Planted ${String.fromCharCode(0x2014)} blocker`;
    writeFileSync(inputsFile, JSON.stringify(planted), "utf8");
    const before = digestOfSite();
    const ledger = await world.review.siteActions.listBySlug(SLUG);
    const mail = outbox().length;

    expect(await withdraw([ids.crew!], cli(outboxSender()))).toBe(1);

    expect(digestOfSite()).toBe(before);
    expect(existsSync(join(siteDir(), "promote-failure.json"))).toBe(true);
    expect(await world.review.siteActions.listBySlug(SLUG)).toEqual(ledger);
    expect(outbox()).toHaveLength(mail);
    expect(out.join("\n")).toContain("the served site is unchanged and still carries the frame. The withdrawal stands");

    writeFileSync(inputsFile, original, "utf8");
    expect(await withdraw([ids.crew!], cli(outboxSender()))).toBe(0);
    expect(await servedPagesText()).not.toContain(ids.crew!);
    expect(existsSync(join(siteDir(), "promote-failure.json"))).toBe(false);
  });

  it("with no served site the withdraw just records, like approve, even with no sender", async () => {
    const { ids } = await sendOwnerPhotos(world, SLUG, ["crew"]);
    rmSync(siteDir(), { recursive: true });
    for (const [id, deps] of [[ids.crew!, cli(outboxSender())]] as const) {
      expect(await run(["--approve", id, "--operator", OPERATOR], deps)).toBe(0);
    }
    out = [];
    expect(await withdraw([ids.crew!], cli(outboxSender({ DATA_BACKEND: "postgres" }), "postgres"))).toBe(0);
    expect(out).toEqual([
      "withdrawn 1 photo: stored objects removed, rows marked withdrawn",
      `recorded  nothing is served for ${SLUG}, so no page carries the photo; the withdrawal is recorded`,
    ]);
    expect(world.state.media.find((m) => m.id === ids.crew)!.reviewStatus).toBe("withdrawn");
    expect(await world.review.siteActions.listBySlug(SLUG)).toEqual([]);
    expect(outbox()).toEqual([]);
    expect(existsSync(siteDir())).toBe(false);
  });
});

describe("the email counts by id against the served map at send time", () => {
  it("a photo put up (its send failed) then withdrawn is told as one off, never as one up and one off; both rows are stamped", async () => {
    const { ids } = await sendOwnerPhotos(world, SLUG, ["crew"]);
    const crew = ids.crew!;
    const failing: PhotoEmailSender = {
      async send() {
        throw new Error("provider down");
      },
    };
    // Promote A puts X up; its email fails, so its row stays unnotified.
    expect(await run(["--approve", crew, "--operator", OPERATOR], cli(failing))).toBe(1);
    expect(await servedPagesText()).toContain(`/_media/${crew}/`);
    const [rowA] = await world.review.siteActions.listBySlug(SLUG);
    expect(rowA).toMatchObject({ payload: { added: [crew], removed: [] }, notifiedAt: null });

    // Promote B, from the withdraw, takes X down; the one email covers both rows.
    world.now = new Date("2026-09-25T13:00:00.000Z");
    expect(await withdraw([crew], cli(outboxSender()))).toBe(0);
    const mail = outbox();
    expect(mail).toHaveLength(1);
    expect(mail[0]!.data).toMatchObject({ added: 0, removed: 1, subject: "1 photo is off your site" });
    const rows = await world.review.siteActions.listBySlug(SLUG);
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.notifiedAt)).toEqual(["2026-09-25T13:00:00.000Z", "2026-09-25T13:00:00.000Z"]);
  });

  it("pendingChange: an added id counts only while served, a removed id only while not, each id once", () => {
    const row = (added: string[], removed: string[]) =>
      ({ payload: { siteRef: "r", added, removed } }) as unknown as import("./review-tables").SitePhotoActionRow;
    expect(pendingChange([row(["x"], []), row([], ["x"])], new Set())).toEqual({ added: 0, removed: 1 });
    expect(pendingChange([row(["x"], []), row(["x"], [])], new Set(["x"]))).toEqual({ added: 1, removed: 0 });
    expect(pendingChange([row(["x", "y"], []), row([], ["y"])], new Set(["x"]))).toEqual({ added: 1, removed: 1 });
  });

  it("an unchanged re-run that finishes a failed notice still counts against what is served", async () => {
    const { ids } = await sendOwnerPhotos(world, SLUG, ["crew"]);
    const failing: PhotoEmailSender = {
      async send() {
        throw new Error("provider down");
      },
    };
    expect(await run(["--approve", ids.crew!, "--operator", OPERATOR], cli(failing))).toBe(1);
    const outcome = await promoteOwnerPhotos(SLUG, promoteDeps(outboxSender()));
    expect(outcome.kind).toBe("unchanged");
    expect(outbox()[0]!.data).toMatchObject({ added: 1, removed: 0 });
  });
});

/**
 * docs/03 INV-14, "Ruling 2026-09-27, half a before/after pair withdrawn".
 * Replaces the pinned refusal that stood here ("B1 holds for half a served
 * pair ... refuses and writes nothing"): the partner comes down as a
 * consequence of the owner's request, stays approved with its grant and
 * bytes, is named on its own grant's row in `pairPartners`, and the email
 * carries the approved pair line and the takedown line. Tests (a) to (i);
 * (h) is in `src/app/_lib/sites/regenerate-owner-photos.test.ts` and (j) in
 * `copy.test.ts`. Synthetic images only (U6).
 */
describe("half a before/after pair withdrawn (the half-pair ruling)", () => {
  const media = (id: string) => world.state.media.find((m) => m.id === id)!;
  const grantOf = (id: string) => world.state.grants.find((g) => g.id === media(id).consentGrantId)!;
  const freshRows = async (before: readonly { id: string }[]) =>
    (await world.review.siteActions.listBySlug(SLUG)).filter((r) => !before.some((b) => b.id === r.id));
  const mailText = (m: OutboxRecord) => (m.data as { text: string }).text;
  const paragraphs = (m: OutboxRecord) => mailText(m).split("\n\n");
  const removals = () => outbox().filter((m) => (m.data as { removed: number }).removed > 0);

  /** The two halves on two grants: one link each, both approved in one run. */
  async function servedOnTwoGrants(): Promise<{ before: string; after: string; beforeGrant: string; afterGrant: string }> {
    const b = await sendOwnerPhotos(world, SLUG, ["job1_before"]);
    const a = await sendOwnerPhotos(world, SLUG, ["job1_after"]);
    expect(b.grantId).not.toBe(a.grantId);
    expect(await run(["--approve", b.ids.job1_before!, a.ids.job1_after!, "--operator", OPERATOR], cli(outboxSender()))).toBe(0);
    const text = await servedPagesText();
    expect(text).toContain(`/_media/${b.ids.job1_before}/`);
    expect(text).toContain(`/_media/${a.ids.job1_after}/`);
    out = [];
    return { before: b.ids.job1_before!, after: a.ids.job1_after!, beforeGrant: b.grantId, afterGrant: a.grantId };
  }

  it("(a) one grant, the before withdrawn: promoted, neither id served, one row naming both with pairPartners, the after kept approved, one email with the before pair line and the takedown line, CF2 empty", async () => {
    const { ids, grantId } = await served(["job1_before", "job1_after"]);
    const before = ids.job1_before!;
    const after = ids.job1_after!;
    const afterRow = { ...media(after) };
    const ledger = await world.review.siteActions.listBySlug(SLUG);
    const mail = removals().length;

    expect(await withdraw([before], cli(outboxSender()))).toBe(0);

    const served_ = (await store.readServedSite(SLUG, roots))!;
    const text = JSON.stringify(served_.pages);
    expect(text).not.toContain(before);
    expect(text).not.toContain(after);
    expect(modelCalls).toBe(0);
    expect(served_.inputs!.ownerChange).toEqual({ added: [], removed: [before, after].sort(), pairPartners: [{ removed: after, because: before }] });

    const fresh = await freshRows(ledger);
    expect(fresh).toHaveLength(1);
    expect(fresh[0]).toMatchObject({
      consentGrantId: grantId,
      payload: { siteRef: served_.ref, added: [], removed: [before, after].sort(), pairPartners: [{ removed: after, because: before }] },
      notifiedAt: world.now.toISOString(),
    });

    // The partner: approved, reviewedAt and reviewedBy unchanged, grant unrevoked, bytes readable.
    expect(media(after)).toMatchObject({ reviewStatus: "approved", reviewedAt: afterRow.reviewedAt, reviewedBy: afterRow.reviewedBy, consentGrantId: afterRow.consentGrantId });
    expect(grantOf(after).revokedAt).toBeNull();
    expect(world.bytes.get(media(after).storagePath)).not.toBeNull();
    expect(await ownerVariantReadable(media(after), world.bytes)).toBe(true);
    expect(media(before).reviewStatus).toBe("withdrawn");

    // One email, the counts by id, then the pair line and the takedown line, verbatim.
    const sent = removals().slice(mail);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.data).toMatchObject({ added: 0, removed: 2, subject: "2 photos are off your site" });
    expect(paragraphs(sent[0]!)).toEqual([
      "Hi, 2 of your photos are off Vandenberg Roofing's site now:",
      `https://${SLUG}.customerready.app/?k=v1.test`,
      "One of the photos that came off was a before photo. We show before and after photos only in pairs, so its after photo came off too. We kept the after photo, and it can go back up later next to a new before photo of that job.",
      PHOTOS_TAKEDOWN_LINE,
      "Brendan",
      "CustomerReady, a product of The North.",
    ]);

    // CF2: the version's change is fully on the ledger.
    expect(ownerLedgerMissing(served_.ref, served_.inputs!.ownerChange, await world.review.siteActions.listBySlug(SLUG))).toEqual({ added: [], removed: [] });

    // The operator was told which partner comes off and that it stays approved.
    expect(out).toContain(
      `pair      ${before}: Its after photo, ${after}, is the other half of the before and after pair on the site, so it comes off the site too. It stays approved: its grant and stored copy are kept, and it can go back up beside a new before photo of that job.`,
    );
    expect(out).toContain(`promoted  ${SLUG}: 0 photos put up, 2 taken down; the new version is served`);
  });

  it("(b) the after withdrawn: the after-variant pair line", async () => {
    const { ids } = await served(["job1_before", "job1_after"]);
    const mail = removals().length;
    expect(await withdraw([ids.job1_after!], cli(outboxSender()))).toBe(0);
    const sent = removals().slice(mail);
    expect(sent).toHaveLength(1);
    expect(paragraphs(sent[0]!)).toContain(PAIR_PARTNER_LINES.after);
    expect(PAIR_PARTNER_LINES.after).toBe(
      "One of the photos that came off was an after photo. We show before and after photos only in pairs, so its before photo came off too. We kept the before photo, and it can go back up later next to a new after photo of that job.",
    );
    expect(mailText(sent[0]!)).not.toContain(PAIR_PARTNER_LINES.before);
    expect(media(ids.job1_before!).reviewStatus).toBe("approved");
    expect(out.some((l) => l.startsWith(`pair      ${ids.job1_after}: Its before photo, ${ids.job1_before},`))).toBe(true);
  });

  it("(c) halves on two grants: two rows, each naming its own photo, pairPartners on the partner's grant's row, one email", async () => {
    const t = await servedOnTwoGrants();
    const ledger = await world.review.siteActions.listBySlug(SLUG);
    const mail = removals().length;
    expect(await withdraw([t.before], cli(outboxSender()))).toBe(0);
    const ref = (await store.readServedSite(SLUG, roots))!.ref;
    const fresh = await freshRows(ledger);
    expect(fresh).toHaveLength(2);
    const onBefore = fresh.find((r) => r.consentGrantId === t.beforeGrant)!;
    const onAfter = fresh.find((r) => r.consentGrantId === t.afterGrant)!;
    expect(onBefore.payload).toEqual({ siteRef: ref, added: [], removed: [t.before] });
    expect(onAfter.payload).toEqual({ siteRef: ref, added: [], removed: [t.after], pairPartners: [{ removed: t.after, because: t.before }] });
    expect(fresh.every((r) => r.notifiedAt === world.now.toISOString())).toBe(true);
    const sent = removals().slice(mail);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.data).toMatchObject({ removed: 2, subject: "2 photos are off your site" });
    expect(paragraphs(sent[0]!)).toContain(PAIR_PARTNER_LINES.before);
    expect(grantOf(t.after).revokedAt).toBeNull();
  });

  it("(d) the before's grant revoked, the after on a live grant: the same outcome and the same line", async () => {
    const t = await servedOnTwoGrants();
    const ledger = await world.review.siteActions.listBySlug(SLUG);
    const mail = removals().length;
    world.state.grants = world.state.grants.map((g) => (g.id === t.beforeGrant ? { ...g, revokedAt: world.now.toISOString() } : g));

    const outcome = await promoteOwnerPhotos(SLUG, promoteDeps(outboxSender()));

    expect(outcome).toMatchObject({ kind: "promoted", added: [], removed: [t.before, t.after].sort(), notify: { notified: true } });
    expect(await servedPagesText()).not.toContain(t.after);
    const fresh = await freshRows(ledger);
    expect(fresh.find((r) => r.consentGrantId === t.afterGrant)!.payload).toMatchObject({ removed: [t.after], pairPartners: [{ removed: t.after, because: t.before }] });
    expect(fresh.find((r) => r.consentGrantId === t.beforeGrant)!.payload).toEqual({ siteRef: expect.any(String), added: [], removed: [t.before] });
    expect(media(t.after).reviewStatus).toBe("approved");
    expect(media(t.before).reviewStatus).toBe("approved");
    const sent = removals().slice(mail);
    expect(sent).toHaveLength(1);
    expect(paragraphs(sent[0]!)).toEqual(expect.arrayContaining([PAIR_PARTNER_LINES.before, PHOTOS_TAKEDOWN_LINE]));
  });

  it("(e) a new before approved later in that job's slot: both go up, '2 of your photos are up' with the takedown line and no pair line", async () => {
    const { ids } = await served(["job1_before", "job1_after"]);
    expect(await withdraw([ids.job1_before!], cli(outboxSender()))).toBe(0);
    const mail = outbox().length;
    const next = await sendOwnerPhotos(world, SLUG, ["job1_before"]);
    out = [];
    expect(await run(["--approve", next.ids.job1_before!, "--operator", OPERATOR], cli(outboxSender()))).toBe(0);
    const text = await servedPagesText();
    expect(text).toContain(`/_media/${next.ids.job1_before}/`);
    expect(text).toContain(`/_media/${ids.job1_after}/`);
    const sent = outbox().slice(mail);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.data).toMatchObject({ added: 2, removed: 0, subject: "2 of your photos are up" });
    expect(paragraphs(sent[0]!)).toContain(PHOTOS_TAKEDOWN_LINE);
    for (const line of Object.values(PAIR_PARTNER_LINES)) expect(mailText(sent[0]!)).not.toContain(line);
  });

  it("(f) another complete approved pair waiting: 2 up, 2 off, the mixed email with the pair line and one takedown line", async () => {
    const { ids } = await served(["job1_before", "job1_after"]);
    // A second job's pair, approved while the first is served: it waits.
    const second = await sendOwnerPhotos(world, SLUG, ["job2_before", "job2_after"]);
    expect(await run(["--approve", second.ids.job2_before!, second.ids.job2_after!, "--operator", OPERATOR], cli(outboxSender()))).toBe(0);
    expect(await servedPagesText()).not.toContain(second.ids.job2_before!);
    const mail = outbox().length;

    expect(await withdraw([ids.job1_before!], cli(outboxSender()))).toBe(0);

    const text = await servedPagesText();
    expect(text).toContain(`/_media/${second.ids.job2_before}/`);
    expect(text).toContain(`/_media/${second.ids.job2_after}/`);
    expect(text).not.toContain(ids.job1_after!);
    const sent = outbox().slice(mail);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.data).toMatchObject({ added: 2, removed: 2, subject: "Photos on your site: 2 up, 2 off" });
    const body = paragraphs(sent[0]!);
    expect(body.slice(0, 4)).toEqual([
      "Hi, 2 of your photos are up on Vandenberg Roofing's site now, and 2 are off:",
      `https://${SLUG}.customerready.app/?k=v1.test`,
      PAIR_PARTNER_LINES.before,
      PHOTOS_TAKEDOWN_LINE,
    ]);
    expect(body.filter((p) => p === PHOTOS_TAKEDOWN_LINE)).toHaveLength(1);
  }, 60_000);

  it("(g) the partner's variant unreadable with its half withdrawn: the takedown finishes", async () => {
    const { ids } = await served(["job1_before", "job1_after"]);
    await world.bytes.remove({ tenantId: world.tenants.get(SLUG)!.tenantId, mediaId: ids.job1_after! });
    expect(await ownerVariantReadable(media(ids.job1_after!), world.bytes)).toBe(false);
    expect(await withdraw([ids.job1_before!], cli(outboxSender()))).toBe(0);
    const text = await servedPagesText();
    expect(text).not.toContain(ids.job1_before!);
    expect(text).not.toContain(ids.job1_after!);
    expect(out).toContain(`skipped   ${ids.job1_after}: variants missing`);
    expect(media(ids.job1_after!).reviewStatus).toBe("approved");
  });

  it("(g) the same unreadable partner with its half not asked still refuses variants_unreadable, and nothing is written", async () => {
    const { ids } = await served(["job1_before", "job1_after"]);
    await world.bytes.remove({ tenantId: world.tenants.get(SLUG)!.tenantId, mediaId: ids.job1_after! });
    const before = digestOfSite();
    const ledger = await world.review.siteActions.listBySlug(SLUG);
    const outcome = await promoteOwnerPhotos(SLUG, promoteDeps(outboxSender()));
    expect(outcome).toMatchObject({ kind: "refused", reason: "variants_unreadable" });
    expect(digestOfSite()).toBe(before);
    expect(await world.review.siteActions.listBySlug(SLUG)).toEqual(ledger);
  });

  it("(g) a half under its floor, not asked, still refuses owner_photo_below_floor; its partner is not exempted", async () => {
    const { ids } = await served(["job1_before", "job1_after"]);
    world.state.media = world.state.media.map((m) => (m.id === ids.job1_before ? { ...m, width: 900, height: 560 } : m));
    const before = digestOfSite();
    const ledger = await world.review.siteActions.listBySlug(SLUG);
    const outcome = await promoteOwnerPhotos(SLUG, promoteDeps(outboxSender()));
    expect(outcome).toMatchObject({ kind: "refused", reason: "owner_photo_below_floor" });
    expect(digestOfSite()).toBe(before);
    expect(await world.review.siteActions.listBySlug(SLUG)).toEqual(ledger);
  });

  it("(i) a failed send, then the partner withdrawn, then a re-run: '2 photos are off' with no pair line", async () => {
    const { ids } = await served(["job1_before", "job1_after"]);
    const failing: PhotoEmailSender = {
      async send() {
        throw new Error("provider down");
      },
    };
    const ledger = await world.review.siteActions.listBySlug(SLUG);
    expect(await withdraw([ids.job1_before!], cli(failing))).toBe(1);
    const [row] = await freshRows(ledger);
    expect(row).toMatchObject({ payload: { pairPartners: [{ removed: ids.job1_after, because: ids.job1_before }] }, notifiedAt: null });
    const mail = outbox().length;

    world.now = new Date("2026-09-25T13:00:00.000Z");
    out = [];
    expect(await withdraw([ids.job1_after!], cli(outboxSender()))).toBe(0);

    const sent = outbox().slice(mail);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.data).toMatchObject({ added: 0, removed: 2, subject: "2 photos are off your site" });
    for (const line of Object.values(PAIR_PARTNER_LINES)) expect(mailText(sent[0]!)).not.toContain(line);
    expect(mailText(sent[0]!)).not.toContain(PHOTOS_TAKEDOWN_LINE);
    // No second row: the site did not change; the one row is now stamped.
    const rows = await freshRows(ledger);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.notifiedAt).toBe("2026-09-25T13:00:00.000Z");
    // The partner was already off the site, so no pair line is printed for it.
    expect(out.some((l) => l.startsWith("pair "))).toBe(false);
  });

  it("the partner put back up before the send drops the pair line; the counts still tell the truth by id", async () => {
    const { ids } = await served(["job1_before", "job1_after"]);
    const failing: PhotoEmailSender = {
      async send() {
        throw new Error("provider down");
      },
    };
    expect(await withdraw([ids.job1_before!], cli(failing))).toBe(1);
    const mail = outbox().length;
    // A new before in the job's slot puts the kept after back up; one email covers both rows.
    const next = await sendOwnerPhotos(world, SLUG, ["job1_before"]);
    await approvePhotos(SLUG, [next.ids.job1_before!], OPERATOR, { tables: world.tables, review: world.review, bytes: world.bytes, now: () => world.now });
    const outcome = await promoteOwnerPhotos(SLUG, promoteDeps(outboxSender()));
    expect(outcome).toMatchObject({ kind: "promoted", added: [next.ids.job1_before, ids.job1_after].sort() });
    const sent = outbox().slice(mail);
    expect(sent).toHaveLength(1);
    // By id: the old before is off, the new before and the after are up.
    expect(sent[0]!.data).toMatchObject({ added: 2, removed: 1 });
    for (const line of Object.values(PAIR_PARTNER_LINES)) expect(mailText(sent[0]!)).not.toContain(line);
  });
});
