import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setProviders } from "@/lib/providers";
import { fakeModelProvider } from "@/lib/providers/models/fake";
import type { ModelProvider } from "@/lib/providers/types";
import { BusinessFacts } from "@/lib/schemas/site";
import { parseFixtureProof } from "@/lib/pipeline/fixture-proof";

/**
 * docs/03 INV-14, "Ruling 2026-09-28, a first generation places approved owner
 * photos", conditions GP1, GP2, GP4 and GP6, end to end through
 * generate-on-request (`./generate.ts`) and the regenerate
 * (`./regenerate.ts`), in files mode:
 *
 *   GP1  the regenerate's first_generation branch places approved photos; its
 *        served branch never passes a source, pinned or unpinned;
 *   GP2  an unclaimed tenant with approved photos gets none, no row, no
 *        email; each of the promote's four step 1b misses does the same; the
 *        site serves either way;
 *   GP4  a promote that throws, or refuses, after the write leaves the site
 *        serving ready with no failure record; CF2 lists the version, GP5's
 *        loader reports it after 36 hours, and `photo-link --approve` on the
 *        placed ids writes the row at the version's finish and sends one
 *        email;
 *   GP6  a photo withdrawn, or its grant revoked, after the source is read
 *        and before the promote comes down in that promote: rows per grant,
 *        one email counted by id at send time.
 *
 * Every image is synthetic (`../photos/testing.ts`, INV-14 U6). Each case
 * generates a site; explicit timeouts, never skipped.
 */
const pinnedBackend = vi.hoisted(() => {
  const previous = process.env.DATA_BACKEND;
  process.env.DATA_BACKEND = "files";
  return previous;
});
afterAll(() => {
  if (pinnedBackend === undefined) delete process.env.DATA_BACKEND;
  else process.env.DATA_BACKEND = pinnedBackend;
});

const { requestSite } = await import("./generate");
const store = await import("./store");
const { regenerateSite } = await import("./regenerate");
const { approvePhotos } = await import("@/app/_lib/photos/review");
const { photoWorld, sendOwnerPhotos } = await import("@/app/_lib/photos/testing");
const { runPhotoLinkCli } = await import("@/app/_lib/photos/cli");
const { collectDashboard } = await import("@/app/_lib/ops/dashboard");
const { loadUnfinishedOwnerChangesForOps, perSlugUnfinishedOwnerChangeReader } = await import("@/app/_lib/ops/unnotified");
type PromoteDeps = import("@/app/_lib/photos/promote").PromoteDeps;
type PhotoEmailMessage = import("@/app/_lib/photos/email").PhotoEmailMessage;
type PhotoWorld = import("@/app/_lib/photos/testing").PhotoWorld;
type FirstGenerationPhotoDeps = import("./first-generation-photos").FirstGenerationPhotoDeps;
type RegenerateDeps = import("./regenerate").RegenerateDeps;
type CandidateRequest = import("./candidate").CandidateRequest;

const VANDENBERG = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");
const SLUG = "alpha-roofing";
const OPERATOR = "Test Operator";
const SLOW = 120_000;
const HOUR_MS = 60 * 60 * 1000;

let dir: string;
let roots: import("./store").StoreRoots;
let opsRoots: import("@/app/_lib/ops/roots").OpsRoots;
let world: PhotoWorld;
/** Runs once, on the generation's first model call: after the source was read, before the promote. */
let onFirstModelCall: (() => void) | null = null;

interface Over {
  claimed?: boolean;
  email?: boolean;
  replyTo?: string | null;
  recipient?: string | null;
  siteLinkThrows?: boolean;
  /** The promote's own served read throws: a promote throw before any row. */
  promoteThrows?: boolean;
  /** Every ledger insert throws: the promote refuses `owner_ledger_pending`. */
  promoteRefuses?: boolean;
}

function promoteDeps(over: Over, sent: PhotoEmailMessage[]): PromoteDeps {
  const siteActions = over.promoteRefuses
    ? {
        ...world.review.siteActions,
        insert: async () => {
          throw new TypeError("ledger down");
        },
      }
    : world.review.siteActions;
  return {
    tables: world.tables,
    review: { ...world.review, siteActions },
    bytes: world.bytes,
    sites: {
      readServed: async (slug) => {
        if (over.promoteThrows) throw new RangeError("store down");
        return store.readServedSite(slug, roots);
      },
      promote: (slug, args) => store.promoteServedSite(slug, args, roots),
      recordFailure: (slug, failure) => store.recordPromoteFailure(slug, failure, roots),
    },
    prospect: (slug) => store.loadProspect(slug, roots),
    recipient: async () => (over.recipient === undefined ? "owner@alpha-roofing.test" : over.recipient),
    siteLink: async (slug) => {
      if (over.siteLinkThrows) throw new Error("PREVIEW_SECRET is not set");
      return `https://${slug}.customerready.app/?k=v1.test`;
    },
    email:
      over.email === false
        ? null
        : {
            async send(message) {
              sent.push(message);
            },
          },
    replyTo: over.replyTo === undefined ? "photos@northlight.test" : over.replyTo,
    now: () => world.now,
  };
}

function photos(over: Over = {}): { deps: FirstGenerationPhotoDeps; sent: PhotoEmailMessage[]; logs: string[] } {
  const sent: PhotoEmailMessage[] = [];
  const logs: string[] = [];
  const deps: FirstGenerationPhotoDeps = {
    claimed: async () => over.claimed ?? true,
    promote: () => promoteDeps(over, sent),
    log: (line) => logs.push(line),
  };
  return { deps, sent, logs };
}

async function approve(ids: string[]): Promise<void> {
  const report = await approvePhotos(SLUG, ids, OPERATOR, { tables: world.tables, review: world.review, bytes: world.bytes, now: () => world.now });
  expect(report.moved.length + report.already.length).toBe(ids.length);
}

async function generate(deps: FirstGenerationPhotoDeps | null) {
  return requestSite(SLUG, { roots, stockPort: null, timeoutMs: 100_000, ownerPhotos: deps });
}

const drawnIds = (pages: Record<string, string>) => new Set([...Object.values(pages).join("\n").matchAll(/\/_media\/([0-9a-z-]+)\//g)].map((m) => m[1]));

/** Approved: the crew photo under one grant, a job 1 pair under a second. */
async function approvedPhotos(): Promise<{ crew: string; pair: string[]; crewGrant: string; pairGrant: string; all: string[] }> {
  const first = await sendOwnerPhotos(world, SLUG, ["crew"]);
  const second = await sendOwnerPhotos(world, SLUG, ["job1_before", "job1_after"]);
  const crew = first.ids.crew as string;
  const pair = [second.ids.job1_before as string, second.ids.job1_after as string].sort();
  const all = [crew, ...pair].sort();
  await approve(all);
  return { crew, pair, crewGrant: first.grantId, pairGrant: second.grantId, all };
}

/** The operator CLI exactly as `scripts/photo-link.ts` binds it, over this world. */
async function photoLink(argv: string[], promote: () => PromoteDeps): Promise<number> {
  return runPhotoLinkCli(argv, { out: () => undefined, err: () => undefined }, {
    backend: "files",
    env: {},
    tables: () => world.tables,
    tenant: world.tenant,
    bytes: () => world.bytesStore,
    review: () => world.review,
    reviewBytes: () => world.bytes,
    promote,
    now: () => world.now,
  });
}

async function cf2Rows() {
  const view = await collectDashboard(opsRoots, {
    backend: "files",
    stockLibrary: async () => ({ state: "files", providerLink: { label: "Pexels", url: "https://www.pexels.com" } }),
    uploads: async () => ({ state: "not_wired" }),
    siteActionsFor: (slug) => world.review.siteActions.listBySlug(slug),
    ledger: () => null,
    now: () => world.now,
    env: { OPS_ALERT_TO: "alerts@thenorth.example", CRON_SECRET: "s".repeat(32) },
    alertSender: () => ({}),
  });
  return view.needsAttention.ownerLedger.rows;
}

/** GP5's loader over this store and world, `hours` after the served version's finish. */
async function gp5(hoursAfterFinish: number) {
  const served = await store.readServedSite(SLUG, roots);
  const at = new Date(Date.parse(served!.generation.finishedAt) + hoursAfterFinish * HOUR_MS);
  const read = perSlugUnfinishedOwnerChangeReader(
    async () => [SLUG],
    (slug) => store.readServedSite(slug, roots),
    (slug) => world.review.siteActions.listBySlug(slug),
  );
  const check = await loadUnfinishedOwnerChangesForOps(at, read);
  if (!check.ok) throw new Error(check.error);
  return check.versions.map((v) => v.ref);
}

/** Nothing placed, nothing logged, nothing sent, and the site serves ready. */
async function expectNoPhotos(outcome: Awaited<ReturnType<typeof generate>>, sent: PhotoEmailMessage[], all: string[]): Promise<void> {
  expect(outcome.status).toBe("ready");
  const served = await store.readServedSite(SLUG, roots);
  expect(served?.inputs?.ownerPhotos).toEqual({});
  expect(served?.inputs && "ownerChange" in served.inputs).toBe(false);
  const drawn = drawnIds(served!.pages);
  for (const id of all) expect(drawn.has(id)).toBe(false);
  expect(await world.review.siteActions.listBySlug(SLUG)).toEqual([]);
  expect(sent).toEqual([]);
  expect(await store.readFailure(SLUG, roots)).toBeNull();
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "northlight-first-gen-photos-"));
  roots = { prospectsRoot: join(dir, "prospects"), sitesRoot: join(dir, "sites") };
  opsRoots = { ...roots, subscriptionsRoot: join(dir, "subscriptions"), interestRoot: join(dir, "interest"), outboxRoot: join(dir, "outbox") };
  world = photoWorld();
  const facts = BusinessFacts.parse(JSON.parse(readFileSync(join(VANDENBERG, "facts.json"), "utf8")) as unknown);
  const proofFile = join(VANDENBERG, "proof.json");
  await store.saveProspect({ slug: SLUG, facts, proof: parseFixtureProof(readFileSync(proofFile, "utf8"), proofFile) }, roots);
  onFirstModelCall = null;
  const inner = fakeModelProvider(VANDENBERG);
  const hooked: ModelProvider = {
    structured(args) {
      const hook = onFirstModelCall;
      onFirstModelCall = null;
      hook?.();
      return inner.structured(args);
    },
  };
  setProviders({ models: hooked, places: null as never, gbp: null as never, domains: null as never, email: null as never, outbound: null as never });
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("GP1: a first generation only", () => {
  it(
    "the regenerate's first_generation branch places the approved photos, and the promote after the write logs them and tells the owner once",
    async () => {
      const { all, crewGrant, pairGrant, crew, pair } = await approvedPhotos();
      const { deps, sent, logs } = photos();
      const regenerateDeps = {
        prospect: (slug: string) => store.loadProspect(slug, roots),
        readServed: (slug: string) => store.readServedSite(slug, roots),
        firstGeneration: async (slug: string) => ({ clearedFailure: false, status: (await requestSite(slug, { roots, stockPort: null, timeoutMs: 100_000, ownerPhotos: deps })).status }),
      } as unknown as RegenerateDeps;
      expect(await regenerateSite(SLUG, regenerateDeps)).toEqual({ kind: "first_generation", clearedFailure: false, status: "ready" });

      const served = await store.readServedSite(SLUG, roots);
      expect(served?.inputs?.ownerChange).toEqual({ added: all, removed: [] });
      const drawn = drawnIds(served!.pages);
      for (const id of all) expect(drawn.has(id)).toBe(true);

      const rows = await world.review.siteActions.listBySlug(SLUG);
      expect(rows.map((r) => [r.consentGrantId, (r.payload as { added: string[] }).added]).sort()).toEqual(
        [
          [crewGrant, [crew]],
          [pairGrant, pair],
        ].sort(),
      );
      for (const r of rows) {
        expect(r.performedAt).toBe(served!.generation.finishedAt);
        expect(r.notifiedAt).not.toBeNull();
        expect((r.payload as { siteRef: string }).siteRef).toBe(served!.ref);
      }
      expect(sent).toHaveLength(1);
      expect(sent[0]!.data).toMatchObject({ added: 3, removed: 0 });
      expect(await store.readFailure(SLUG, roots)).toBeNull();
      expect(await cf2Rows()).toEqual([]);
      expect(logs.some((l) => l.includes(SLUG) && l.includes("promote after the write: unchanged"))).toBe(true);
    },
    SLOW,
  );

  it(
    "the served branch passes no source, pinned (claimed) or unpinned (unclaimed)",
    async () => {
      await approvedPhotos();
      expect((await generate(null)).status).toBe("ready");
      for (const claimed of [true, false]) {
        const seen: CandidateRequest[] = [];
        const { deps: ownerPhotoDeps } = photos();
        const regenerateDeps: RegenerateDeps = {
          prospect: (slug) => store.loadProspect(slug, roots),
          readServed: (slug) => store.readServedSite(slug, roots),
          promote: (slug, args) => store.promoteServedSite(slug, args, roots),
          recordDiscard: async () => undefined,
          firstGeneration: async () => {
            throw new Error("not a first generation");
          },
          claimed: async () => claimed,
          recipient: async () => "owner@alpha-roofing.test",
          siteLink: async (slug) => `https://${slug}.customerready.app/?k=v1.test`,
          email: { async send() {} },
          replyTo: "photos@northlight.test",
          channel: () => "fixture-replay",
          stockPort: null,
          noticeApproved: true,
          ownerPhotos: ownerPhotoDeps.promote,
          build: async (req) => {
            seen.push(req);
            throw new Error("stop: the request is what this test reads");
          },
        };
        await expect(regenerateSite(SLUG, regenerateDeps)).rejects.toThrow("stop");
        expect(seen).toHaveLength(1);
        expect("ownerPhotos" in seen[0]!).toBe(false);
        expect("pin" in seen[0]!).toBe(claimed);
      }
    },
    SLOW,
  );
});

describe("GP2: claimed and preflighted, else no photos", () => {
  it(
    "an unclaimed tenant with approved photos places none, writes no row and sends nothing; the site serves",
    async () => {
      const { all } = await approvedPhotos();
      const { deps, sent, logs } = photos({ claimed: false });
      await expectNoPhotos(await generate(deps), sent, all);
      expect(logs).toEqual([]);
    },
    SLOW,
  );

  it.each([
    ["no_email_sender", { email: false }],
    ["no_reply_to", { replyTo: null }],
    ["no_recipient", { recipient: null }],
    ["no_site_link", { siteLinkThrows: true }],
  ] as const)(
    "the step 1b miss %s places none, writes no row and sends nothing; the site serves",
    async (reason, over) => {
      const { all } = await approvedPhotos();
      const { deps, sent, logs } = photos(over);
      await expectNoPhotos(await generate(deps), sent, all);
      expect(logs).toEqual([`[generate] ${SLUG}: generating without owner photos (${reason})`]);
    },
    SLOW,
  );
});

describe("GP4: the promote is part of the generation, and never its failure", () => {
  it.each([
    ["throws", { promoteThrows: true }],
    ["refuses", { promoteRefuses: true }],
  ] as const)(
    "the promote %s after the write: the site serves ready, no failure record, CF2 and GP5 list it, and --approve finishes it with one email",
    async (_how, over) => {
      const { all } = await approvedPhotos();
      const failing = photos(over);
      const outcome = await generate(failing.deps);
      expect(outcome.status).toBe("ready");
      expect(await store.readFailure(SLUG, roots)).toBeNull();
      expect((await generate(failing.deps)).status).toBe("ready");

      const served = await store.readServedSite(SLUG, roots);
      expect(served?.inputs?.ownerChange).toEqual({ added: all, removed: [] });
      expect(await world.review.siteActions.listBySlug(SLUG)).toEqual([]);
      expect(failing.sent).toEqual([]);
      expect(failing.logs.some((l) => l.includes(SLUG) && l.includes("promote after the write"))).toBe(true);

      // CF2 lists it, and GP5 reports it past 36 hours, not before.
      const cf2 = await cf2Rows();
      expect(cf2).toHaveLength(1);
      expect(cf2[0]).toMatchObject({ slug: SLUG });
      expect(cf2[0]?.cli).toContain(`--approve ${all.join(" ")}`);
      expect(await gp5(35)).toEqual([]);
      expect(await gp5(37)).toEqual([served!.ref]);

      // The finishing command: `photo-link --approve` on the placed ids.
      world.now = new Date(Date.parse(served!.generation.finishedAt) + 2 * HOUR_MS);
      const good = photos();
      expect(await photoLink([SLUG, "--approve", ...all, "--operator", OPERATOR], good.deps.promote)).toBe(0);
      const rows = await world.review.siteActions.listBySlug(SLUG);
      expect(rows.length).toBe(2);
      for (const r of rows) {
        expect(r.performedAt).toBe(served!.generation.finishedAt);
        expect((r.payload as { siteRef: string }).siteRef).toBe(served!.ref);
        expect(r.notifiedAt).toBe(world.now.toISOString());
      }
      expect(good.sent).toHaveLength(1);
      expect(good.sent[0]!.data).toMatchObject({ added: 3, removed: 0 });
      expect((await store.readServedSite(SLUG, roots))?.ref).toBe(served!.ref);
      expect(await cf2Rows()).toEqual([]);
      expect(await gp5(37)).toEqual([]);
    },
    SLOW,
  );
});

describe("GP6: withdrawn or revoked between the source read and the promote", () => {
  it.each(["withdraw", "revoke"] as const)(
    "%s: the post-write promote takes it down as asked, rows per grant, one email counted by id at send time",
    async (how) => {
      const { crew, pair, crewGrant, pairGrant, all } = await approvedPhotos();
      const { deps, sent } = photos();
      // After the source is read (the offer runs before the build), before the promote.
      onFirstModelCall = () => {
        if (how === "withdraw") world.state.media = world.state.media.map((m) => (m.id === crew ? { ...m, reviewStatus: "withdrawn" } : m));
        else world.state.grants = world.state.grants.map((g) => (g.id === crewGrant ? { ...g, revokedAt: world.now.toISOString() } : g));
      };
      const outcome = await generate(deps);
      expect(outcome.status).toBe("ready");
      expect(onFirstModelCall).toBeNull();

      const served = await store.readServedSite(SLUG, roots);
      expect(served?.inputs?.ownerChange).toEqual({ added: [], removed: [crew] });
      const drawn = drawnIds(served!.pages);
      expect(drawn.has(crew)).toBe(false);
      for (const id of pair) expect(drawn.has(id)).toBe(true);

      const rows = await world.review.siteActions.listBySlug(SLUG);
      const v1 = rows.find((r) => (r.payload as { added: string[] }).added.length === all.length || (r.payload as { added: string[] }).added.includes(crew));
      const v1Ref = (v1!.payload as { siteRef: string }).siteRef;
      const summary = rows
        .map((r) => {
          const p = r.payload as { siteRef: string; added: string[]; removed: string[] };
          return { grant: r.consentGrantId, version: p.siteRef === v1Ref ? "generated" : "promoted", added: p.added, removed: p.removed };
        })
        .sort((a, b) => `${a.grant}${a.version}`.localeCompare(`${b.grant}${b.version}`));
      expect(summary).toEqual(
        [
          { grant: crewGrant, version: "generated", added: [crew], removed: [] },
          { grant: crewGrant, version: "promoted", added: [], removed: [crew] },
          { grant: pairGrant, version: "generated", added: pair, removed: [] },
        ].sort((a, b) => `${a.grant}${a.version}`.localeCompare(`${b.grant}${b.version}`)),
      );
      expect((served!.ref)).not.toBe(v1Ref);
      for (const r of rows) expect(r.notifiedAt).not.toBeNull();
      expect(sent).toHaveLength(1);
      expect(sent[0]!.data).toMatchObject({ added: 2, removed: 1 });
      expect(await store.readFailure(SLUG, roots)).toBeNull();
    },
    SLOW,
  );
});
