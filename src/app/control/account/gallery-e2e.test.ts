import { copyFileSync, cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * Issue #66, the signed-in Growth and Command gallery run, end to end on
 * fixtures and mocks only. Every step goes through the code a real owner and
 * operator would reach, with the production wiring (`photos/wiring.ts`) over
 * the files backend:
 *
 *   1. the operator mints the photo link (`runPhotoLinkCli`, as
 *      `scripts/photo-link.ts` binds it); the link email goes to a mocked
 *      sender, which is where the test reads the link from;
 *   2. the owner opens it and sends before and after photos through the
 *      `/u/<token>` route handler (synthetic images, INV-14's proof rule);
 *   3. the operator approves them (`--approve`, which runs the promote);
 *   4. the owner, signed in, reads the /account gallery section, picks two
 *      pairs from its radio lists and captions them through `addPairAction`;
 *   5. the tenant site route serves both pairs with captions and alt text;
 *   6. the owner takes one pair off (`removePairAction`) and it is gone on the
 *      next request, with no ledger row and no email (the owner's own act,
 *      ADR-0040's compliance review);
 *   7. the operator withdraws a photo of the pair still showing, which writes
 *      the site_photos action_log row and sends the B5 removal email with the
 *      pair line (G1, #133), to the mocked sender.
 *
 * Foundation is refused at step 4 and never shows the multi-pair gallery,
 * even with pairs left from a plan it moved down from. Command runs the same
 * steps as Growth.
 *
 * Mocked: the signed-in session, `next/navigation`'s redirect, and the
 * transactional photo email sender. Owner bytes use the storage provider's
 * keyless fake (`NORTHLIGHT_OWNER_BYTES=memory`). Nothing is uploaded to real
 * storage, no email leaves the process, and no model is called after the
 * fixture generation.
 */

const pinned = vi.hoisted(() => {
  const keys = [
    "DATA_BACKEND",
    "NORTHLIGHT_PROSPECTS_DIR",
    "NORTHLIGHT_SITES_DIR",
    "NORTHLIGHT_SUBSCRIPTIONS_DIR",
    "NORTHLIGHT_PHOTOS_DIR",
    "NORTHLIGHT_OUTBOX_DIR",
    "NORTHLIGHT_OWNER_BYTES",
    "NORTHLIGHT_REPLY_TO",
    "PREVIEW_SHARE_SECRET",
  ] as const;
  const previous = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  process.env.DATA_BACKEND = "files";
  return { keys, previous };
});
afterAll(() => {
  for (const key of pinned.keys) {
    const value = pinned.previous[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

const mocks = vi.hoisted(() => ({
  session: null as null | { slug: string; accountId: string; email: string },
  sent: [] as Array<{ to: string; replyTo: string; template: string; data: Record<string, unknown> }>,
}));

vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
}));
vi.mock("@/app/_lib/accounts/current-session", () => ({ currentSession: async () => mocks.session }));
vi.mock("@/app/_lib/photos/email", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/photos/email")>()),
  transactionalPhotoEmailSender: () => ({
    async send(message: { to: string; replyTo: string; template: string; data: Record<string, unknown> }) {
      mocks.sent.push(structuredClone(message));
    },
  }),
}));

const { setProviders } = await import("@/lib/providers");
const { fakeModelProvider } = await import("@/lib/providers/models/fake");
const { fakeOwnerGallery } = await import("@/lib/providers/db/owner-gallery-fake");
const { BusinessFacts } = await import("@/lib/schemas/site");
const { parseFixtureProof } = await import("@/lib/pipeline/fixture-proof");
const { requestSite } = await import("@/app/_lib/sites/generate");
const sitesStore = await import("@/app/_lib/sites/store");
const { emptySubscription, overwriteSubscription } = await import("@/app/_lib/billing/store");
const { runPhotoLinkCli } = await import("@/app/_lib/photos/cli");
const { transactionalPhotoEmailSender, watchedReplyTo } = await import("@/app/_lib/photos/email");
const { PAIR_PARTNER_LINES, PHOTOS_TAKEDOWN_LINE, realOwnerConditionsMet } = await import("@/app/_lib/photos/copy");
const wiring = await import("@/app/_lib/photos/wiring");
const { syntheticImage, formPost, stepPost, linkRequest } = await import("@/app/_lib/photos/testing");
const { installMemoryOwnerGalleryForTests } = await import("@/app/_lib/owner-gallery/memory");
const { ownerGalleryStore, ownerGalleryView } = await import("@/app/_lib/owner-gallery/store");
const { galleryPhotoTables } = await import("@/app/_lib/owner-gallery/serve");
const photoRoute = await import("@/app/control/u/[token]/route");
const siteRoute = await import("@/app/site/[[...path]]/route");
const { addPairAction, captionPairAction, movePairAction, removePairAction } = await import("./gallery-actions");
const { OwnerGallerySection } = await import("./gallery");
const thumbRoute = await import("./gallery-photo/[mediaId]/route");
type OwnerGalleryTable = import("@/lib/providers/db/types").OwnerGalleryTable;
type TierId = NonNullable<import("@/app/_lib/billing/store").SubscriptionRecord["tier"]>;

const VANDENBERG = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");
const SLUG = "vandenberg-roofing";
const ACCOUNT = "acct_e2egalleryowner00000000";
const OWNER = "owner@vandenberg.test";
const REPLY_TO = "photos@northlight.test";
const OPERATOR = "Brendan Operator";
const CONTROL = "http://localhost:3000";
/** Two captions in the owner's words that the fixture's confirmed record supports. */
const CAPTION_A = "Storm damage, two slopes replaced";
const CAPTION_B = "New gutters and downspouts on a 1938 colonial";
const JOBS = ["job1", "job2", "job3"] as const;

let dir: string;
let gallery: OwnerGalleryTable;
let out: string[];
let err: string[];
const io = { out: (l: string) => out.push(l), err: (l: string) => err.push(l) };

function providers(models: import("@/lib/providers/types").ModelProvider): void {
  setProviders({ models, places: null as never, gbp: null as never, domains: null as never, email: null as never, outbound: null as never });
}

/** The CLI exactly as `scripts/photo-link.ts` binds it, over the files backend. */
function operatorCli(argv: string[]): Promise<number> {
  return runPhotoLinkCli([SLUG, ...argv], io, {
    backend: "files",
    env: process.env,
    tables: () => wiring.photoTablesFor("files"),
    tenant: wiring.storeTenantFacts("files"),
    bytes: () => wiring.ownerBytesFor("files"),
    review: () => wiring.reviewTablesFor("files"),
    reviewBytes: () => wiring.ownerBytesFor("files"),
    promote: () => wiring.promoteDepsFor("files"),
    linkMail: { sender: transactionalPhotoEmailSender(), replyTo: watchedReplyTo(process.env), recipient: wiring.accountAddress },
  });
}

async function setPlan(tier: TierId): Promise<void> {
  await overwriteSubscription({
    ...emptySubscription(SLUG),
    state: "active",
    tier,
    accountId: ACCOUNT,
    ownerEmail: OWNER,
    claimedAt: "2026-10-01T12:00:00.000Z",
    startedAt: "2026-10-01T12:00:00.000Z",
    publishedAt: "2026-10-01T12:00:00.000Z",
  });
}

/**
 * Timeouts, sized to what each part measures on a loaded machine. One case
 * runs the whole owner flow (six photos re-encoded, approved with variants,
 * every gallery page served five times), about 4 to 5 seconds alone and more
 * under the full suite, so each case gets 30 seconds rather than vitest's 5.
 * The fixture generation runs once per file, not per case.
 */
const CASE_TIMEOUT_MS = 30_000;
const SETUP_TIMEOUT_MS = 60_000;
const EACH_TIMEOUT_MS = 15_000;

/** The generated fixture site, made once and copied into each case's own directory. */
let template: string;
/** The six synthetic phone photos, encoded once with fixed shades so every run sends the same bytes. */
const PHOTOS = new Map<string, Uint8Array>();

beforeAll(async () => {
  template = mkdtempSync(join(tmpdir(), "northlight-gallery-e2e-template-"));
  const roots = { prospectsRoot: join(template, "prospects"), sitesRoot: join(template, "sites") };
  const facts = BusinessFacts.parse(JSON.parse(readFileSync(join(VANDENBERG, "facts.json"), "utf8")) as unknown);
  const proofFile = join(VANDENBERG, "proof.json");
  await sitesStore.saveProspect({ slug: SLUG, facts, proof: parseFixtureProof(readFileSync(proofFile, "utf8"), proofFile) }, roots);
  // Files mode records the tenant's pack as a plan.json beside facts.json (trades_replacement here).
  copyFileSync(join(VANDENBERG, "plan.json"), join(roots.prospectsRoot, SLUG, "plan.json"));
  providers(fakeModelProvider(VANDENBERG));
  const outcome = await requestSite(SLUG, { roots, stockPort: null, timeoutMs: 10_000 });
  if (outcome.status !== "ready") throw new Error(`fixture generation did not finish: ${outcome.status}`);
  providers({
    async structured() {
      throw new Error("a model was called during the gallery run");
    },
  });
  let shade = 20;
  for (const job of JOBS) {
    for (const half of ["before", "after"] as const) {
      shade += 30;
      PHOTOS.set(`${job}_${half}`, await syntheticImage("jpeg", 1600, 1000, shade));
    }
  }
}, SETUP_TIMEOUT_MS);

afterAll(() => {
  rmSync(template, { recursive: true, force: true });
});

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "northlight-gallery-e2e-"));
  cpSync(join(template, "prospects"), join(dir, "prospects"), { recursive: true });
  cpSync(join(template, "sites"), join(dir, "sites"), { recursive: true });
  process.env.NORTHLIGHT_PROSPECTS_DIR = join(dir, "prospects");
  process.env.NORTHLIGHT_SITES_DIR = join(dir, "sites");
  process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR = join(dir, "subscriptions");
  process.env.NORTHLIGHT_PHOTOS_DIR = join(dir, "photos");
  process.env.NORTHLIGHT_OUTBOX_DIR = join(dir, "outbox");
  process.env.NORTHLIGHT_OWNER_BYTES = "memory";
  process.env.NORTHLIGHT_REPLY_TO = REPLY_TO;
  process.env.PREVIEW_SHARE_SECRET = "0123456789abcdef0123456789abcdef";
  gallery = fakeOwnerGallery({ tenantOrThrow: (_op, slug) => ({ id: slug }), tenantBySlug: (slug) => ({ id: slug }), slugOf: (id) => id }).ownerGallery;
  installMemoryOwnerGalleryForTests(gallery);
  mocks.session = null;
  mocks.sent = [];
  out = [];
  err = [];
}, EACH_TIMEOUT_MS);

afterEach(() => {
  installMemoryOwnerGalleryForTests(null);
  mocks.session = null;
  rmSync(dir, { recursive: true, force: true });
}, EACH_TIMEOUT_MS);

// ------------------------------------------------------------------ steps

/** Steps 1 to 3: the link minted and emailed, six photos sent from the phone, the operator approves them. */
async function photosFromPhone(): Promise<Record<string, string>> {
  expect(await operatorCli(["--origin", CONTROL]), err.join("\n")).toBe(0);
  const linkMail = mocks.sent.find((m) => m.template === "photo_link");
  expect(linkMail).toMatchObject({ to: OWNER, replyTo: REPLY_TO });
  const token = new URL(String(linkMail!.data.linkUrl)).pathname.split("/").pop()!;
  const params = { params: Promise.resolve({ token }) };
  const next = (req: Request) => new NextRequest(req);

  expect((await photoRoute.GET(next(linkRequest(token)), params)).status).toBe(200);
  expect((await photoRoute.POST(next(stepPost(token, "agree")), params)).status).toBe(200);
  for (const [slot, bytes] of PHOTOS) {
    const res = await photoRoute.POST(next(formPost(token, slot, bytes)), params);
    expect(res.status).toBe(200);
  }
  expect((await photoRoute.POST(next(stepPost(token, "done", "&confirm=1")), params)).status).toBe(200);

  const pending = await wiring.reviewTablesFor("files").ownerReview.listByStatus(SLUG, "pending");
  const ids = Object.fromEntries(pending.map((row) => [row.slot, row.id]));
  expect(Object.keys(ids).sort()).toEqual(JOBS.flatMap((j) => [`${j}_after`, `${j}_before`]).sort());

  out = [];
  err = [];
  expect(await operatorCli(["--approve", ...Object.values(ids), "--operator", OPERATOR]), err.join("\n")).toBe(0);
  return ids;
}

function signIn(): void {
  mocks.session = { slug: SLUG, accountId: ACCOUNT, email: OWNER };
}

async function act(action: (form: FormData) => Promise<void>, fields: Record<string, string>): Promise<string> {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  try {
    await action(form);
  } catch (e) {
    const to = (e as { to?: string }).to;
    if (to) return to;
    throw e;
  }
  throw new Error("the action did not redirect");
}

/** The /account gallery section as page.tsx renders it for the signed-in owner. */
async function accountGallery(tier: TierId): Promise<string> {
  const prospect = await sitesStore.loadProspect(SLUG);
  const view = await ownerGalleryView(SLUG, { state: "active", tier }, "trades_replacement", galleryPhotoTables(), undefined, prospect!.facts);
  return renderToStaticMarkup(
    createElement(OwnerGallerySection, { view, addAction: addPairAction, captionAction: captionPairAction, moveAction: movePairAction, removeAction: removePairAction }),
  );
}

/** /account/gallery-photo/<id>, the signed-in owner's own thumbnail. */
async function thumbStatus(mediaId: string): Promise<number> {
  const req = new NextRequest(new URL(`${CONTROL}/account/gallery-photo/${mediaId}`));
  return (await thumbRoute.GET(req, { params: Promise.resolve({ mediaId }) })).status;
}

/** The radio values the section offers for one half, in order. */
const picks = (html: string, name: "before" | "after") => [...html.matchAll(new RegExp(`name="${name}" value="([0-9a-f-]{36})"`, "g"))].map((m) => m[1]!);

/** Every page of the tenant's site that carries a gallery band, served through the site route. */
async function servedGalleryPages(): Promise<string[]> {
  const stored = await sitesStore.readServedSite(SLUG);
  const pages: string[] = [];
  for (const path of Object.keys(stored!.pages)) {
    const host = `${SLUG}.customerready.app`;
    const headers = new Headers({ host, "x-northlight-host": host, "x-northlight-slug": SLUG });
    const segments = path.split("/").filter(Boolean);
    const res = await siteRoute.GET(new NextRequest(new URL(`http://${host}${path}`), { headers }), {
      params: Promise.resolve({ path: segments.length ? segments : undefined }),
    });
    expect(res.status).toBe(200);
    const html = await res.text();
    if (html.includes('<section id="gallery" ')) pages.push(html);
  }
  expect(pages.length).toBeGreaterThan(0);
  return pages;
}

const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]!);
const ownerPairs = (html: string) => (html.match(/<figure class="job filled og-pair">/g) ?? []).length;
const ledger = () => wiring.reviewTablesFor("files").siteActions.listBySlug(SLUG);
const outboxFiles = () => (existsSync(join(dir, "outbox")) ? readdirSync(join(dir, "outbox")) : []);

// ------------------------------------------------------------------ the run

describe("issue #66: the real-owner gate is open, and this suite does not change it", () => {
  it("U2, U7 and G1 are met, so a real owner's link may be minted", () => {
    expect(realOwnerConditionsMet()).toBe(true);
  });
});

describe.each(["growth", "command"] as const)("issue #66 end to end, signed in on %s", (tier) => {
  it("uploads from the phone link, pairs and captions two jobs, shows both on the site, removes one, and a withdraw writes the ledger and the B5 email", async () => {
    await setPlan(tier);
    const ids = await photosFromPhone();

    // The promote put job 1 up as the stored pair. Jobs 2 and 3 are on no page yet.
    const before = await servedGalleryPages();
    for (const html of before) {
      expect(html).toContain(`/_media/${ids.job1_before}/`);
      for (const job of ["job2", "job3"]) {
        expect(html).not.toContain(ids[`${job}_before`]);
        expect(html).not.toContain(ids[`${job}_after`]);
      }
      expect(ownerPairs(html)).toBe(0);
    }

    // Step 4: the owner reads /account's gallery section and picks from what it offers.
    signIn();
    const section = await accountGallery(tier);
    expect(section).toContain("Before and after gallery");
    const befores = picks(section, "before");
    const afters = picks(section, "after");
    for (const job of JOBS) {
      expect(befores).toContain(ids[`${job}_before`]);
      expect(afters).toContain(ids[`${job}_after`]);
    }
    expect(await act(addPairAction, { before: ids.job2_before!, after: ids.job2_after!, caption: CAPTION_A })).toBe("/account?gallery=added#gallery");
    expect(await act(addPairAction, { before: ids.job3_before!, after: ids.job3_after!, caption: `  ${CAPTION_B}  ` })).toBe("/account?gallery=added#gallery");
    // A caption with a claim the record does not carry is refused, and nothing is saved.
    expect(await act(addPairAction, { before: ids.job1_before!, after: ids.job1_after!, caption: "Best roofer in Michigan" })).toMatch(/^\/account\?gallery=claims/);
    expect((await ownerGalleryStore().list(SLUG)).map((p) => p.caption)).toEqual([CAPTION_A, CAPTION_B]);

    const listed = await accountGallery(tier);
    expect(listed).toContain("On your site, in this order");
    expect(listed).toContain(`alt="Before: ${esc(CAPTION_A)}"`);
    expect(listed).toContain(`alt="After: ${esc(CAPTION_B)}"`);
    expect(await thumbStatus(ids.job3_before!)).toBe(200);

    // Step 5: both pairs on the site, captions and alt text from the owner's words, the stored pair kept first.
    for (const html of await servedGalleryPages()) {
      expect(ownerPairs(html)).toBe(2);
      for (const [job, caption] of [
        ["job2", CAPTION_A],
        ["job3", CAPTION_B],
      ] as const) {
        expect(html).toContain(`<figcaption class="og-caption">${esc(caption)}</figcaption>`);
        expect(html).toContain(`alt="Before: ${esc(caption)}"`);
        expect(html).toContain(`alt="After: ${esc(caption)}"`);
        expect(html).toContain(`/_media/${ids[`${job}_before`]}/`);
        expect(html).toContain(`/_media/${ids[`${job}_after`]}/`);
      }
      expect(html).toContain(`/_media/${ids.job1_before}/`);
      expect(html.indexOf(`og-caption">${esc(CAPTION_A)}`)).toBeLessThan(html.indexOf(`og-caption">${esc(CAPTION_B)}`));
    }

    // Step 6: the owner takes the job 2 pair off. Gone on the next request; the owner's own act writes no row and sends nothing.
    const ledgerBeforeRemove = await ledger();
    const mailBeforeRemove = mocks.sent.length;
    const [pairA] = await ownerGalleryStore().list(SLUG);
    expect(await act(removePairAction, { id: pairA!.id })).toBe("/account?gallery=removed#gallery");
    for (const html of await servedGalleryPages()) {
      expect(ownerPairs(html)).toBe(1);
      // The confirmed job card with the same words may come back under the pairs; the owner's pair does not.
      expect(html).not.toContain(`<figcaption class="og-caption">${esc(CAPTION_A)}`);
      expect(html).not.toContain(`alt="Before: ${esc(CAPTION_A)}"`);
      expect(html).not.toContain(ids.job2_before);
      expect(html).not.toContain(ids.job2_after);
      expect(html).toContain(`<figcaption class="og-caption">${esc(CAPTION_B)}</figcaption>`);
    }
    expect(await ledger()).toEqual(ledgerBeforeRemove);
    expect(mocks.sent).toHaveLength(mailBeforeRemove);
    // Its photos stay approved and can be paired again.
    expect(picks(await accountGallery(tier), "before")).toContain(ids.job2_before);

    // Step 7: the owner asks for the job 3 before photo down. The withdraw takes the pair off,
    // writes the site_photos action_log row on its grant, and sends the B5 email with the pair line.
    const ledgerBeforeWithdraw = await ledger();
    out = [];
    err = [];
    expect(await operatorCli(["--withdraw", ids.job3_before!, "--operator", OPERATOR]), err.join("\n")).toBe(0);
    for (const html of await servedGalleryPages()) {
      expect(ownerPairs(html)).toBe(0);
      expect(html).not.toContain(`<figcaption class="og-caption">${esc(CAPTION_B)}`);
      expect(html).not.toContain(`alt="Before: ${esc(CAPTION_B)}"`);
      expect(html).not.toContain(ids.job3_before);
      expect(html).not.toContain(ids.job3_after);
      expect(html).toContain(`/_media/${ids.job1_before}/`);
    }
    const fresh = (await ledger()).filter((r) => !ledgerBeforeWithdraw.some((b) => b.id === r.id));
    expect(fresh).toHaveLength(1);
    expect(fresh[0]).toMatchObject({
      class: "site_photos",
      action: "site_photos.promote",
      payload: expect.objectContaining({
        added: [],
        removed: [ids.job3_before, ids.job3_after].sort(),
        pairPartners: [{ removed: ids.job3_after, because: ids.job3_before }],
      }),
    });
    expect(fresh[0]!.notifiedAt).not.toBeNull();
    const removal = mocks.sent.slice(mailBeforeRemove).filter((m) => m.template === "photos_up");
    expect(removal).toHaveLength(1);
    expect(removal[0]).toMatchObject({ to: OWNER, replyTo: REPLY_TO, data: expect.objectContaining({ added: 0, removed: 2 }) });
    expect(String(removal[0]!.data.text)).toContain(PAIR_PARTNER_LINES.before);
    expect(String(removal[0]!.data.text)).toContain(PHOTOS_TAKEDOWN_LINE);
    expect(await accountGallery(tier)).toContain("Photo taken down");
    expect(await thumbStatus(ids.job3_before!)).toBe(404);
    mocks.session = null;
    expect(await thumbStatus(ids.job3_after!)).toBe(404);

    // Every email went to the mocked sender; the files outbox was never written.
    expect(outboxFiles()).toEqual([]);
  }, CASE_TIMEOUT_MS);
});

describe("issue #66 end to end, signed in on Foundation", () => {
  it("refuses the owner's pair, shows no gallery section, and serves no multi-pair gallery", async () => {
    await setPlan("foundation");
    const ids = await photosFromPhone();
    const stored = (await servedGalleryPages()).join("\n");

    signIn();
    expect(await accountGallery("foundation")).toBe("");
    expect(await act(addPairAction, { before: ids.job2_before!, after: ids.job2_after!, caption: CAPTION_A })).toMatch(/^\/account\?gallery=unavailable/);
    expect(await ownerGalleryStore().list(SLUG)).toEqual([]);

    const served = await servedGalleryPages();
    expect(served.join("\n")).toBe(stored);
    for (const html of served) {
      expect(ownerPairs(html)).toBe(0);
      expect(html).toContain(`/_media/${ids.job1_before}/`);
      expect(html).not.toContain(ids.job2_before);
    }
  }, CASE_TIMEOUT_MS);

  it("a Growth owner's pairs stop showing when the plan moves to Foundation, and can still be taken off", async () => {
    await setPlan("growth");
    const ids = await photosFromPhone();
    signIn();
    expect(await act(addPairAction, { before: ids.job2_before!, after: ids.job2_after!, caption: CAPTION_A })).toBe("/account?gallery=added#gallery");
    expect(await act(addPairAction, { before: ids.job3_before!, after: ids.job3_after!, caption: CAPTION_B })).toBe("/account?gallery=added#gallery");
    for (const html of await servedGalleryPages()) expect(ownerPairs(html)).toBe(2);

    await setPlan("foundation");
    for (const html of await servedGalleryPages()) {
      expect(ownerPairs(html)).toBe(0);
      expect(html).not.toContain(`alt="Before: ${esc(CAPTION_B)}"`);
      expect(html).not.toContain(ids.job3_before);
    }
    const section = await accountGallery("foundation");
    expect(section).toContain("Your plan doesn&#x27;t include the gallery");
    expect(picks(section, "before")).toEqual([]);
    const [first] = await ownerGalleryStore().list(SLUG);
    expect(await act(removePairAction, { id: first!.id })).toBe("/account?gallery=removed#gallery");
    expect(await ownerGalleryStore().list(SLUG)).toHaveLength(1);
  }, CASE_TIMEOUT_MS);
});
