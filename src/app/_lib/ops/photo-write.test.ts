import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { setProviders } from "@/lib/providers";
import { fakeModelProvider } from "@/lib/providers/models/fake";
import { BusinessFacts } from "@/lib/schemas/site";
import { parseFixtureProof } from "@/lib/pipeline/fixture-proof";

/**
 * `applyPhotoWrite`, the owner-photo console orchestration (ADR-0022 decision 6b,
 * INV-28 clause 5 amendment), proven end to end against a real generated site.
 *
 * THE DUAL LEDGER AND THE B4 TAKEDOWN. A withdraw removes the object, marks the
 * row, runs the ADR-0019 decision 6 promote UNCHANGED (drops the frame off the
 * served version, writes the action_log row on the site_photos grant), and writes
 * one ops_audit row naming the operator. Both ledgers, not one instead of the
 * other. The mint keeps its postgres-mode no_email_sender refusal, so it never
 * creates a real link without a sender.
 *
 * The route-level mutation proof (a read-only session refused, mutating nothing)
 * is in `src/app/control/ops/uploads/act/route.test.ts`.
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

const { requestSite } = await import("@/app/_lib/sites/generate");
const store = await import("@/app/_lib/sites/store");
const { promoteOwnerPhotos } = await import("@/app/_lib/photos/promote");
const { approvePhotos } = await import("@/app/_lib/photos/review");
const { photoWorld, sendOwnerPhotos } = await import("@/app/_lib/photos/testing");
const { applyPhotoWrite } = await import("./photo-write");
const { opsCsrfToken } = await import("./csrf");
const { OPS_SESSION_COOKIE } = await import("./gate");
type PromoteDeps = import("@/app/_lib/photos/promote").PromoteDeps;
type PhotoWorld = import("@/app/_lib/photos/testing").PhotoWorld;
type PhotoWriteDeps = import("./photo-write").PhotoWriteDeps;
type ResolvedOpsSession = import("./accounts-db").ResolvedOpsSession;
type OpsAuditEntry = import("./accounts-db").OpsAuditEntry;
type PhotoEmailMessage = import("@/app/_lib/photos/email").PhotoEmailMessage;

const VANDENBERG = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");
const SLUG = "alpha-roofing";
const OWNER = "owner@alpha-roofing.test";
const REPLY_TO = "photos@northlight.test";
const COOKIE = "a-session-cookie-value";
const SECRET = "z".repeat(40);
const savedSecret = process.env.OPS_SESSION_SIGNING_SECRET;

let dir: string;
let roots: import("@/app/_lib/sites/store").StoreRoots;
let world: PhotoWorld;
let audit: OpsAuditEntry[];
let sent: PhotoEmailMessage[];

function providersWith(models: import("@/lib/providers/types").ModelProvider): void {
  setProviders({ models, places: null as never, gbp: null as never, domains: null as never, email: null as never, outbound: null as never });
}

function promoteDeps(email: PromoteDeps["email"] = { async send(m) { sent.push(m); } }): PromoteDeps {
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

function writeDeps(over: Partial<PhotoWriteDeps> = {}): PhotoWriteDeps {
  return {
    backend: "files",
    tables: world.tables,
    review: world.review,
    bytes: world.bytes,
    promote: promoteDeps(),
    tenant: world.tenant,
    linkMail: { sender: { async send(m) { sent.push(m); } }, replyTo: REPLY_TO, recipient: async () => OWNER },
    audit: async (e) => { audit.push(e); },
    now: () => world.now,
    ...over,
  };
}

const GATE: ResolvedOpsSession = {
  session: { id: "sess-1", operatorId: "op-1", createdAt: "2026-09-26T00:00:00.000Z", expiresAt: "2026-09-27T00:00:00.000Z", revokedAt: null },
  operator: { id: "op-1", displayName: "Dana Ops", secretScrypt: "x", createdAt: "2026-09-26T00:00:00.000Z", disabledAt: null },
};

function req(fields: Record<string, string>): NextRequest {
  const csrf = opsCsrfToken(COOKIE, { OPS_SESSION_SIGNING_SECRET: SECRET }) as string;
  return new NextRequest("http://localhost/control/ops/uploads/act", {
    method: "POST",
    headers: {
      host: "localhost:3000",
      origin: "http://localhost:3000",
      "content-type": "application/x-www-form-urlencoded",
      cookie: `${OPS_SESSION_COOKIE}=${COOKIE}`,
    },
    body: new URLSearchParams({ ...fields, csrf }).toString(),
  });
}

beforeEach(async () => {
  process.env.OPS_SESSION_SIGNING_SECRET = SECRET;
  dir = mkdtempSync(join(tmpdir(), "northlight-photowrite-"));
  roots = { prospectsRoot: join(dir, "prospects"), sitesRoot: join(dir, "sites") };
  world = photoWorld();
  audit = [];
  sent = [];
  const facts = BusinessFacts.parse(JSON.parse(readFileSync(join(VANDENBERG, "facts.json"), "utf8")) as unknown);
  const proofFile = join(VANDENBERG, "proof.json");
  await store.saveProspect({ slug: SLUG, facts, proof: parseFixtureProof(readFileSync(proofFile, "utf8"), proofFile) }, roots);
  providersWith(fakeModelProvider(VANDENBERG));
  const outcome = await requestSite(SLUG, { roots, stockPort: null, timeoutMs: 10_000 });
  if (outcome.status !== "ready") throw new Error(`generation did not finish: ${outcome.status}`);
  providersWith({
    async structured() {
      throw new Error("a model was called during a console write");
    },
  });
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  if (savedSecret === undefined) delete process.env.OPS_SESSION_SIGNING_SECRET;
  else process.env.OPS_SESSION_SIGNING_SECRET = savedSecret;
});

describe("approve fires the promote and writes both ledgers", () => {
  it("puts the photo up, writes the action_log row on the grant AND one photo.approve ops_audit row", async () => {
    const { ids, grantId } = await sendOwnerPhotos(world, SLUG, ["crew"]);
    const res = await applyPhotoWrite(req({ action: "approve", slug: SLUG, id: ids.crew as string, confirm: "1" }), GATE, () => writeDeps());
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("http://localhost:3000/ops/uploads?approve=promoted");
    expect((await store.readServedSite(SLUG, roots))!.pages["/"]).toContain(ids.crew as string);

    const rows = await world.review.siteActions.listBySlug(SLUG);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ consentGrantId: grantId, class: "site_photos", action: "site_photos.promote", payload: { added: [ids.crew], removed: [] } });
    expect(audit).toEqual([{ operatorId: "op-1", action: "photo.approve", target: `${SLUG}/${ids.crew}`, detail: { slug: SLUG, mediaId: ids.crew } }]);
  });
});

describe("approve reports what the promote actually did (operator truth)", () => {
  it("with no email sender in postgres mode: records the approval and its ops_audit row, puts nothing up, and reports no_email_sender, not success", async () => {
    const { ids } = await sendOwnerPhotos(world, SLUG, ["crew"]);
    const before = (await store.readServedSite(SLUG, roots))!;
    const res = await applyPhotoWrite(
      req({ action: "approve", slug: SLUG, id: ids.crew as string, confirm: "1" }),
      GATE,
      () => writeDeps({ backend: "postgres", promote: promoteDeps(null) }),
    );
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("http://localhost:3000/ops/uploads?approve=no_email_sender");
    expect(res.headers.get("location")).not.toContain("approve=promoted");

    // The approval stands and is audited, exactly as before.
    expect((await world.tables.ownerMedia.getById(SLUG, ids.crew as string))!.reviewStatus).toBe("approved");
    expect(audit).toEqual([{ operatorId: "op-1", action: "photo.approve", target: `${SLUG}/${ids.crew}`, detail: { slug: SLUG, mediaId: ids.crew } }]);
    // Nothing went up: the served version is unchanged and no action_log row was written.
    const after = (await store.readServedSite(SLUG, roots))!;
    expect(after.ref).toBe(before.ref);
    expect(after.pages["/"]).not.toContain(ids.crew as string);
    expect(await world.review.siteActions.listBySlug(SLUG)).toEqual([]);
    expect(sent).toEqual([]);
  });

  it("with nothing served: records the approval and reports no_served_site", async () => {
    const { ids } = await sendOwnerPhotos(world, SLUG, ["crew"]);
    const base = promoteDeps();
    const res = await applyPhotoWrite(
      req({ action: "approve", slug: SLUG, id: ids.crew as string, confirm: "1" }),
      GATE,
      () => writeDeps({ promote: { ...base, sites: { ...base.sites, readServed: async () => null } } }),
    );
    expect(res.headers.get("location")).toBe("http://localhost:3000/ops/uploads?approve=no_served_site");
    expect((await world.tables.ownerMedia.getById(SLUG, ids.crew as string))!.reviewStatus).toBe("approved");
    expect(audit.map((e) => e.action)).toEqual(["photo.approve"]);
  });

  it("a promote that throws after the approval reports promote_error and still writes exactly one ops_audit row, naming the throw (condition 2)", async () => {
    const { ids } = await sendOwnerPhotos(world, SLUG, ["crew"]);
    const base = promoteDeps();
    const res = await applyPhotoWrite(
      req({ action: "approve", slug: SLUG, id: ids.crew as string, confirm: "1" }),
      GATE,
      () =>
        writeDeps({
          promote: {
            ...base,
            sites: {
              ...base.sites,
              readServed: async () => {
                throw new Error(`store down for ${OWNER}`);
              },
            },
          },
        }),
    );
    expect(res.headers.get("location")).toBe("http://localhost:3000/ops/uploads?approve=promote_error");
    expect((await world.tables.ownerMedia.getById(SLUG, ids.crew as string))!.reviewStatus).toBe("approved");
    expect(audit).toEqual([
      { operatorId: "op-1", action: "photo.approve", target: `${SLUG}/${ids.crew}`, detail: { slug: SLUG, mediaId: ids.crew, promote: "threw", error: "Error" } },
    ]);
    // The error class, never its message: the message carried an address.
    expect(JSON.stringify(audit)).not.toContain(OWNER);
    // The consent ledger is untouched: only the promote writes action_log, and it threw.
    expect(await world.review.siteActions.listBySlug(SLUG)).toEqual([]);
  });

  it("an id that is not this tenant's photo approves nothing and reports not_found, writing no audit row", async () => {
    const res = await applyPhotoWrite(
      req({ action: "approve", slug: SLUG, id: "33333333-3333-4333-8333-333333333333", confirm: "1" }),
      GATE,
      () => writeDeps(),
    );
    expect(res.headers.get("location")).toBe("http://localhost:3000/ops/uploads?approve=not_found");
    expect(audit).toEqual([]);
  });
});

describe("withdraw drops the frame and writes both ledgers (B4)", () => {
  it("takes the photo off the served site, writes the removal action_log row AND one photo.withdraw ops_audit row", async () => {
    const { ids } = await sendOwnerPhotos(world, SLUG, ["crew"]);
    await approvePhotos(SLUG, [ids.crew as string], "Seed Op", { tables: world.tables, review: world.review, bytes: world.bytes, now: () => world.now });
    const up = await promoteOwnerPhotos(SLUG, promoteDeps());
    if (up.kind !== "promoted") throw new Error(`setup promote: ${up.kind}`);
    expect((await store.readServedSite(SLUG, roots))!.pages["/"]).toContain(ids.crew as string);
    audit = [];

    const res = await applyPhotoWrite(req({ action: "withdraw", slug: SLUG, id: ids.crew as string, typedSlug: SLUG }), GATE, () => writeDeps());
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("http://localhost:3000/ops/uploads?withdraw=removed");

    // The frame is dropped from the served version.
    expect((await world.tables.ownerMedia.getById(SLUG, ids.crew as string))!.reviewStatus).toBe("withdrawn");
    expect((await store.readServedSite(SLUG, roots))!.pages["/"]).not.toContain(ids.crew as string);

    // Ledger 1: the consent-bound action_log row the promote writes (removal).
    // Scope to THIS photo's removal row by its payload, never "the latest row":
    // the setup's add row and this remove row share the fixed world.now timestamp,
    // so listBySlug order between them is not defined and a positional read races.
    const rows = await world.review.siteActions.listBySlug(SLUG);
    const removal = rows.find((r) => (r.payload as { removed?: readonly string[] }).removed?.includes(ids.crew as string));
    expect(removal, "a site_photos.promote row removing this photo").toBeDefined();
    expect(removal).toMatchObject({ class: "site_photos", action: "site_photos.promote", payload: { added: [], removed: [ids.crew] } });
    expect(typeof removal!.consentGrantId).toBe("string");
    // Ledger 2: the operator-accountability ops_audit row, alongside it.
    expect(audit).toEqual([{ operatorId: "op-1", action: "photo.withdraw", target: `${SLUG}/${ids.crew}`, detail: { slug: SLUG, mediaId: ids.crew } }]);
  });
});

describe("withdraw reports what the promote actually did (operator truth)", () => {
  it("with no email sender in postgres mode: the photo is withdrawn and audited, the frame stays, and it reports no_email_sender", async () => {
    const { ids } = await sendOwnerPhotos(world, SLUG, ["crew"]);
    await approvePhotos(SLUG, [ids.crew as string], "Seed Op", { tables: world.tables, review: world.review, bytes: world.bytes, now: () => world.now });
    const up = await promoteOwnerPhotos(SLUG, promoteDeps());
    if (up.kind !== "promoted") throw new Error(`setup promote: ${up.kind}`);
    audit = [];

    const res = await applyPhotoWrite(
      req({ action: "withdraw", slug: SLUG, id: ids.crew as string, typedSlug: SLUG }),
      GATE,
      () => writeDeps({ backend: "postgres", promote: promoteDeps(null) }),
    );
    expect(res.headers.get("location")).toBe("http://localhost:3000/ops/uploads?withdraw=no_email_sender");
    expect((await world.tables.ownerMedia.getById(SLUG, ids.crew as string))!.reviewStatus).toBe("withdrawn");
    // The served version still draws the frame: the promote refused.
    expect((await store.readServedSite(SLUG, roots))!.pages["/"]).toContain(ids.crew as string);
    expect(audit.map((e) => e.action)).toEqual(["photo.withdraw"]);
  });

  it("a photo the served site never drew reports not_on_site", async () => {
    const { ids } = await sendOwnerPhotos(world, SLUG, ["crew"]);
    await approvePhotos(SLUG, [ids.crew as string], "Seed Op", { tables: world.tables, review: world.review, bytes: world.bytes, now: () => world.now });
    const res = await applyPhotoWrite(req({ action: "withdraw", slug: SLUG, id: ids.crew as string, typedSlug: SLUG }), GATE, () => writeDeps());
    expect(res.headers.get("location")).toBe("http://localhost:3000/ops/uploads?withdraw=not_on_site");
    expect(audit.map((e) => e.action)).toEqual(["photo.withdraw"]);
  });
});

/** Seeds an approved crew photo that is on the served site, and clears the audit. */
async function crewOnSite(): Promise<string> {
  const { ids } = await sendOwnerPhotos(world, SLUG, ["crew"]);
  await approvePhotos(SLUG, [ids.crew as string], "Seed Op", { tables: world.tables, review: world.review, bytes: world.bytes, now: () => world.now });
  const up = await promoteOwnerPhotos(SLUG, promoteDeps());
  if (up.kind !== "promoted") throw new Error(`setup promote: ${up.kind}`);
  audit = [];
  return ids.crew as string;
}

/** A promote whose prospect read throws, with an address in the message. */
function throwingPromote(): PromoteDeps {
  return {
    ...promoteDeps(),
    prospect: async () => {
      throw new Error(`prospect read failed for ${OWNER}`);
    },
  };
}

const failingAudit = async (): Promise<void> => {
  throw new Error("ops_audit insert refused");
};

describe("condition 2: a recorded withdraw is audited even when a later step throws", () => {
  it("a promote that throws after the withdraw is recorded leaves exactly one photo.withdraw row, with promote threw", async () => {
    const id = await crewOnSite();
    const res = await applyPhotoWrite(req({ action: "withdraw", slug: SLUG, id, typedSlug: SLUG }), GATE, () => writeDeps({ promote: throwingPromote() }));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("http://localhost:3000/ops/uploads?withdraw=promote_error");
    expect((await world.tables.ownerMedia.getById(SLUG, id))!.reviewStatus).toBe("withdrawn");
    expect(audit).toEqual([
      { operatorId: "op-1", action: "photo.withdraw", target: `${SLUG}/${id}`, detail: { slug: SLUG, mediaId: id, promote: "threw", error: "Error" } },
    ]);
    expect(JSON.stringify(audit)).not.toContain(OWNER);
  });

  it("a mark that throws after the object is removed leaves exactly one row, with bytesRemoved and markWithdrawn threw", async () => {
    const id = await crewOnSite();
    const tables = {
      ...world.tables,
      ownerMedia: {
        ...world.tables.ownerMedia,
        markWithdrawn: async () => {
          throw new Error("row update refused");
        },
      },
    };
    const res = await applyPhotoWrite(req({ action: "withdraw", slug: SLUG, id, typedSlug: SLUG }), GATE, () => writeDeps({ tables }));
    expect(res.headers.get("location")).toBe("http://localhost:3000/ops/uploads?photo=failed");
    expect(audit).toEqual([
      {
        operatorId: "op-1",
        action: "photo.withdraw",
        target: `${SLUG}/${id}`,
        detail: { slug: SLUG, mediaId: id, bytesRemoved: true, markWithdrawn: "threw", error: "Error" },
      },
    ]);
  });

  it("a served read that throws after the row is withdrawn leaves exactly one row, with readServed threw", async () => {
    const id = await crewOnSite();
    const base = promoteDeps();
    const res = await applyPhotoWrite(
      req({ action: "withdraw", slug: SLUG, id, typedSlug: SLUG }),
      GATE,
      () =>
        writeDeps({
          promote: {
            ...base,
            sites: {
              ...base.sites,
              readServed: async () => {
                throw new Error("store down");
              },
            },
          },
        }),
    );
    expect(res.headers.get("location")).toBe("http://localhost:3000/ops/uploads?photo=failed");
    expect((await world.tables.ownerMedia.getById(SLUG, id))!.reviewStatus).toBe("withdrawn");
    expect(audit).toEqual([
      { operatorId: "op-1", action: "photo.withdraw", target: `${SLUG}/${id}`, detail: { slug: SLUG, mediaId: id, readServed: "threw", error: "Error" } },
    ]);
  });

  it("a re-run on an already withdrawn row records nothing new and still writes no row when the promote throws", async () => {
    const id = await crewOnSite();
    await applyPhotoWrite(req({ action: "withdraw", slug: SLUG, id, typedSlug: SLUG }), GATE, () => writeDeps());
    audit = [];
    const res = await applyPhotoWrite(req({ action: "withdraw", slug: SLUG, id, typedSlug: SLUG }), GATE, () => writeDeps({ promote: throwingPromote() }));
    expect(res.status).toBe(303);
    expect(audit).toEqual([]);
  });
});

describe("condition 2: a reject whose object removal landed is audited when the status move throws", () => {
  it("leaves exactly one photo.reject row with bytesRemoved and reject threw", async () => {
    const { ids } = await sendOwnerPhotos(world, SLUG, ["crew"]);
    const review = {
      ...world.review,
      ownerReview: {
        ...world.review.ownerReview,
        reject: async () => {
          throw new Error("status update refused");
        },
      },
    };
    const res = await applyPhotoWrite(req({ action: "reject", slug: SLUG, id: ids.crew as string, confirm: "1" }), GATE, () => writeDeps({ review }));
    expect(res.headers.get("location")).toBe("http://localhost:3000/ops/uploads?photo=failed");
    expect(audit).toEqual([
      {
        operatorId: "op-1",
        action: "photo.reject",
        target: `${SLUG}/${ids.crew}`,
        detail: { slug: SLUG, mediaId: ids.crew, bytesRemoved: true, reject: "threw", error: "Error" },
      },
    ]);
  });

  it("a reject that throws before any removal writes no row", async () => {
    const { ids } = await sendOwnerPhotos(world, SLUG, ["crew"]);
    const tables = {
      ...world.tables,
      ownerMedia: {
        ...world.tables.ownerMedia,
        getById: async () => {
          throw new Error("read refused");
        },
      },
    };
    const res = await applyPhotoWrite(req({ action: "reject", slug: SLUG, id: ids.crew as string, confirm: "1" }), GATE, () => writeDeps({ tables }));
    expect(res.headers.get("location")).toBe("http://localhost:3000/ops/uploads?photo=failed");
    expect(audit).toEqual([]);
  });
});

describe("an audit-write failure never hides what the write did", () => {
  it("approve: a promote that throws still reports promote_error, with audit=failed added, and the request does not throw", async () => {
    const { ids } = await sendOwnerPhotos(world, SLUG, ["crew"]);
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const res = await applyPhotoWrite(
        req({ action: "approve", slug: SLUG, id: ids.crew as string, confirm: "1" }),
        GATE,
        () => writeDeps({ promote: throwingPromote(), audit: failingAudit }),
      );
      expect(res.status).toBe(303);
      expect(res.headers.get("location")).toBe("http://localhost:3000/ops/uploads?approve=promote_error&audit=failed");
      // The gap is logged by action and error class, never by either message.
      expect(logged.mock.calls).toEqual([["[ops] ops_audit row not written for photo.approve: Error"]]);
    } finally {
      logged.mockRestore();
    }
  });

  it("withdraw: a promote that throws still reports promote_error, with audit=failed added", async () => {
    const id = await crewOnSite();
    const res = await applyPhotoWrite(
      req({ action: "withdraw", slug: SLUG, id, typedSlug: SLUG }),
      GATE,
      () => writeDeps({ promote: throwingPromote(), audit: failingAudit }),
    );
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("http://localhost:3000/ops/uploads?withdraw=promote_error&audit=failed");
  });

  it("approve: a promote that succeeds still reports promoted, with audit=failed added", async () => {
    const { ids } = await sendOwnerPhotos(world, SLUG, ["crew"]);
    const res = await applyPhotoWrite(
      req({ action: "approve", slug: SLUG, id: ids.crew as string, confirm: "1" }),
      GATE,
      () => writeDeps({ audit: failingAudit }),
    );
    expect(res.headers.get("location")).toBe("http://localhost:3000/ops/uploads?approve=promoted&audit=failed");
    expect((await store.readServedSite(SLUG, roots))!.pages["/"]).toContain(ids.crew as string);
  });
});

describe("mint keeps the postgres-mode no_email_sender refusal", () => {
  it("refuses to mint a link when no transactional sender is configured, creating nothing", async () => {
    const res = await applyPhotoWrite(
      req({ action: "mint", slug: SLUG }),
      GATE,
      () => writeDeps({ backend: "postgres", linkMail: { sender: null, replyTo: null, recipient: async () => OWNER } }),
    );
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("http://localhost:3000/ops/uploads?mint=no_email_sender");
    // No link row was written, and nothing was audited.
    expect(world.state.requests).toEqual([]);
    expect(audit).toEqual([]);
  });

  it("mints and emails the link in files mode with a sender, recording photo.mint", async () => {
    const res = await applyPhotoWrite(req({ action: "mint", slug: SLUG }), GATE, () => writeDeps());
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("http://localhost:3000/ops/uploads?mint=sent");
    expect(sent.map((m) => m.template)).toContain("photo_link");
    expect(audit).toEqual([{ operatorId: "op-1", action: "photo.mint", target: SLUG, detail: { slug: SLUG, delivered: true } }]);
  });

  it("a link row minted and then a delivery lookup that throws is still audited once, delivery threw, and reports not_sent", async () => {
    const res = await applyPhotoWrite(
      req({ action: "mint", slug: SLUG }),
      GATE,
      () =>
        writeDeps({
          linkMail: {
            sender: { async send(m) { sent.push(m); } },
            replyTo: REPLY_TO,
            recipient: async () => {
              throw new Error(`account read failed for ${OWNER}`);
            },
          },
        }),
    );
    expect(res.headers.get("location")).toBe("http://localhost:3000/ops/uploads?mint=not_sent");
    expect(world.state.requests).toHaveLength(1);
    expect(audit).toEqual([{ operatorId: "op-1", action: "photo.mint", target: SLUG, detail: { slug: SLUG, delivered: false, delivery: "threw", error: "Error" } }]);
    expect(JSON.stringify(audit)).not.toContain(OWNER);
  });
});

describe("CSRF is required", () => {
  it("refuses a request whose CSRF token does not match the session cookie", async () => {
    const bad = new NextRequest("http://localhost/control/ops/uploads/act", {
      method: "POST",
      headers: {
        host: "localhost:3000",
        origin: "http://localhost:3000",
        "content-type": "application/x-www-form-urlencoded",
        cookie: `${OPS_SESSION_COOKIE}=${COOKIE}`,
      },
      body: new URLSearchParams({ action: "mint", slug: SLUG, csrf: "wrong" }).toString(),
    });
    const res = await applyPhotoWrite(bad, GATE, () => writeDeps());
    expect(res.status).toBe(404);
    expect(audit).toEqual([]);
  });
});
