import { crc32, deflateSync } from "node:zlib";
import { beforeEach, describe, expect, it } from "vitest";
import { readStockMetadata } from "@/lib/providers/storage";
import { deadLinkPage, escapeHtml, STYLE_HASH } from "./html";
import { handlePhotoLinkRequest, PHOTO_PAGE_HEADERS, readCapped } from "./handler";
import { mintPhotoLink } from "./link";
import { parseConsentEvidence, renderedConsentText } from "./consent";
import * as copy from "./copy";
import { OwnerStorageNotWiredError, ownerMasterPath } from "./tables";
import {
  ACCOUNT_A,
  EXIF_MARKER,
  fixedRandom,
  formPost,
  GPS_MARKER,
  gpsJpeg,
  linkRequest,
  photoWorld,
  rawPost,
  stepPost,
  syntheticImage,
  TENANT_A,
  TENANT_B,
  type PhotoWorld,
  type WorldTenant,
} from "./testing";

// The owner photo boundary end to end through the HTTP handler: ADR-0019
// decisions 1 to 3, INV-1 (site_photos), INV-14 ruling 2026-09-25 (U1, U3,
// U5). Every image is synthetic (the ruling's proof rule).

let world: PhotoWorld;
const send = (req: Request) => handlePhotoLinkRequest(req, tokenOf(req), () => world.deps());

function tokenOf(req: Request): string {
  return new URL(req.url).pathname.split("/").pop() as string;
}

async function mint(slug = "alpha-roofing", fill = 7): Promise<string> {
  const outcome = await mintPhotoLink(slug, { tables: world.tables, tenant: world.tenant, now: () => world.now, random: fixedRandom(fill) });
  if (outcome.kind !== "minted") throw new Error(`mint refused: ${outcome.kind}`);
  return outcome.token;
}

async function agreed(slug = "alpha-roofing", fill = 7): Promise<string> {
  const token = await mint(slug, fill);
  const res = await send(stepPost(token, "agree"));
  expect(res.status).toBe(200);
  return token;
}

function headerRecord(res: Response): Record<string, string> {
  const out: Record<string, string> = {};
  res.headers.forEach((value, key) => (out[key] = value));
  return out;
}

beforeEach(() => {
  world = photoWorld();
});

// ------------------------------------------------------------- dead links

describe("every dead link gets the same 404, before any body is read", () => {
  it("unknown, malformed, expired, done, revoked, superseded, full, wrong host, changed account and canceled are indistinguishable", async () => {
    const answers: Response[] = [];

    answers.push(await send(linkRequest("A".repeat(22)))); // right shape, no row
    answers.push(await send(linkRequest("not-a-token")));
    answers.push(await send(linkRequest(`${"A".repeat(21)}=`)));

    const expired = await mint("alpha-roofing", 1);
    world.now = new Date(world.now.getTime() + 14 * 24 * 60 * 60 * 1000);
    answers.push(await send(linkRequest(expired)));
    world.now = new Date("2026-09-25T12:00:00.000Z");

    const done = await agreed("alpha-roofing", 2);
    expect((await send(stepPost(done, "done", "&confirm=1"))).status).toBe(200);
    answers.push(await send(linkRequest(done)));

    const revoked = await mint("alpha-roofing", 3);
    await world.tables.photoRequests.revokeOpen("alpha-roofing", world.now.toISOString());
    answers.push(await send(linkRequest(revoked)));

    const superseded = await mint("alpha-roofing", 4);
    await mint("alpha-roofing", 5);
    answers.push(await send(linkRequest(superseded)));

    const full = await agreed("alpha-roofing", 6);
    const link = world.state.requests.find((r) => r.completedAt === null && r.supersededAt === null && r.revokedAt === null);
    const grant = link?.consentGrantId as string;
    for (let i = 0; i < 24; i += 1) {
      world.state.media.push({
        id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
        tenantId: TENANT_A,
        slug: "alpha-roofing",
        slot: "crew",
        storagePath: "x",
        altText: "x",
        license: "owner_upload",
        reviewStatus: "pending",
        reviewedAt: null,
        reviewedBy: null,
        consentGrantId: grant,
        photoRequestId: link?.id as string,
        width: 1000,
        height: 800,
        bytes: 1,
        contentSha256: String(i).padStart(64, "0"),
        clientUploadId: null,
        createdAt: world.now.toISOString(),
      });
    }
    answers.push(await send(linkRequest(full)));

    const live = await agreed("beta-plumbing", 8);
    answers.push(await send(linkRequest(live, { host: "beta-plumbing.customerready.app" })));
    answers.push(await send(linkRequest(live, { host: "evil.example" })));

    world.tenants.set("beta-plumbing", { ...(world.tenants.get("beta-plumbing") as WorldTenant), accountId: "acct_someoneelse0000000000" });
    answers.push(await send(linkRequest(live)));
    world.tenants.set("beta-plumbing", { ...(world.tenants.get("beta-plumbing") as WorldTenant), accountId: "acct_bbbbbbbbbbbbbbbbbbbbbbbb", state: "canceled" });
    answers.push(await send(linkRequest(live)));

    expect(answers).toHaveLength(12);
    const bodies = await Promise.all(answers.map((r) => r.text()));
    const headers = answers.map(headerRecord);
    for (let i = 0; i < answers.length; i += 1) {
      expect(answers[i]?.status, `answer ${i}`).toBe(404);
      expect(bodies[i], `answer ${i}`).toBe(deadLinkPage());
      expect(headers[i], `answer ${i}`).toEqual(headers[0]);
    }
    expect(bodies[0]).not.toContain("Alpha");
    expect(bodies[0]).toContain("14 days at most");
    expect(bodies[0]).toContain(escapeHtml("Closing a link doesn't delete anything you already sent, and it's all still yours."));
  });

  it("a dead link refuses a POST of every step with the same page, and reads no body", async () => {
    const token = await agreed();
    await send(stepPost(token, "done", "&confirm=1"));
    let pulled = false;
    const body = new ReadableStream<Uint8Array>(
      {
        pull() {
          pulled = true;
        },
      },
      { highWaterMark: 0 },
    );
    const req = new Request(`http://localhost:3000/control/u/${token}?step=photo&slot=crew`, {
      method: "POST",
      headers: { host: "localhost:3000", "content-type": "image/jpeg" },
      body,
      duplex: "half",
    } as RequestInit);
    const res = await handlePhotoLinkRequest(req, token, () => world.deps());
    expect(res.status).toBe(404);
    expect(await res.text()).toBe(deadLinkPage());
    expect(pulled).toBe(false);
    for (const step of ["agree", "done"] as const) expect((await send(stepPost(token, step))).status).toBe(404);
    expect(world.bytes.puts).toBe(0);
  });
});

// ------------------------------------------------------ U1, consent first

describe("U1: no byte is accepted before the grant row exists", () => {
  it("a photo posted before Agree is refused before its body is read, and nothing is stored", async () => {
    const token = await mint();
    const res = await send(formPost(token, "crew", await syntheticImage("jpeg")));
    expect(res.status).toBe(409);
    expect(await res.text()).toContain(escapeHtml(copy.AGREE_BUTTON));
    expect(world.bytes.puts).toBe(0);
    expect(world.bytes.objects.size).toBe(0);
    expect(world.state.grants).toHaveLength(0);
    expect(world.state.media).toHaveLength(0);
  });

  it("a failed grant write stores no grant, no row and no byte", async () => {
    const token = await mint();
    const insert = world.tables.sitePhotoGrants.insert;
    (world.tables.sitePhotoGrants as { insert: typeof insert }).insert = async () => {
      throw new Error("grant write failed");
    };
    await expect(send(stepPost(token, "agree"))).rejects.toThrow("grant write failed");
    (world.tables.sitePhotoGrants as { insert: typeof insert }).insert = insert;

    const res = await send(formPost(token, "crew", await syntheticImage("jpeg")));
    expect(res.status).toBe(409);
    expect(world.state.grants).toHaveLength(0);
    expect(world.bytes.puts).toBe(0);
    expect(world.state.media).toHaveLength(0);
  });

  it("a grant written but never attached to the link still admits no byte", async () => {
    const token = await mint();
    const attach = world.tables.photoRequests.attachGrant;
    (world.tables.photoRequests as { attachGrant: typeof attach }).attachGrant = async () => {
      throw new Error("attach failed");
    };
    await expect(send(stepPost(token, "agree"))).rejects.toThrow("attach failed");
    (world.tables.photoRequests as { attachGrant: typeof attach }).attachGrant = attach;
    expect(world.state.grants).toHaveLength(1);

    const res = await send(formPost(token, "crew", await syntheticImage("jpeg")));
    expect(res.status).toBe(409);
    expect(world.bytes.puts).toBe(0);
  });

  it("Agree writes one site_photos grant by photo_link, the rendered text and version as evidence, then bytes land under it", async () => {
    const token = await agreed();
    expect(world.state.grants).toHaveLength(1);
    const grant = world.state.grants[0];
    const link = world.state.requests[0];
    expect(grant).toMatchObject({ class: "site_photos", method: "photo_link", tenantId: TENANT_A, revokedAt: null });
    expect(grant?.grantedBy).toBe(`photo_link:${link?.id} account:${ACCOUNT_A}`);
    expect(parseConsentEvidence(grant?.evidence as string)).toEqual({
      wordingVersion: copy.PHOTO_CONSENT_WORDING_VERSION,
      text: renderedConsentText("Alpha Roofing"),
      button: copy.AGREE_BUTTON,
    });
    expect(link?.consentGrantId).toBe(grant?.id);

    const res = await send(formPost(token, "crew", await syntheticImage("jpeg")));
    expect(res.status).toBe(200);
    expect(await res.text()).toContain(escapeHtml(copy.SENT));
    expect(world.state.media).toHaveLength(1);
    const media = world.state.media[0];
    expect(media).toMatchObject({
      license: "owner_upload",
      reviewStatus: "pending",
      consentGrantId: grant?.id,
      photoRequestId: link?.id,
      slot: "crew",
      tenantId: TENANT_A,
      altText: "Alpha Roofing crew on a job",
      clientUploadId: null,
    });
    expect(media?.storagePath).toBe(ownerMasterPath(TENANT_A, media?.id as string));
    expect(world.bytes.get(media?.storagePath as string)).not.toBeNull();
  });

  it("a second Agree on a covered link writes no second grant", async () => {
    const token = await agreed();
    await send(stepPost(token, "agree"));
    expect(world.state.grants).toHaveLength(1);
  });
});

// --------------------------------------------------------- U5, re-consent

describe("U5: the four re-consent rules", () => {
  it("rule 1: reopening a covered link skips the consent and welcomes the owner back", async () => {
    const token = await agreed();
    await send(formPost(token, "crew", await syntheticImage("jpeg")));
    const html = await (await send(linkRequest(token))).text();
    expect(html).not.toContain(escapeHtml(copy.AGREE_BUTTON));
    expect(html).toContain(escapeHtml(copy.WELCOME_BACK));
    expect(world.state.grants).toHaveLength(1);
  });

  it("rule 1: a revoked grant shows the consent again, and Agree writes a new grant without touching the old", async () => {
    const token = await agreed();
    const old = structuredClone(world.state.grants[0]);
    world.state.grants[0] = { ...(world.state.grants[0] as NonNullable<typeof old>), revokedAt: world.now.toISOString() };
    expect(await (await send(linkRequest(token))).text()).toContain(escapeHtml(copy.AGREE_BUTTON));
    expect((await send(formPost(token, "crew", await syntheticImage("jpeg")))).status).toBe(409);
    expect(world.bytes.puts).toBe(0);

    await send(stepPost(token, "agree"));
    expect(world.state.grants).toHaveLength(2);
    expect(world.state.grants[0]).toEqual({ ...old, revokedAt: world.now.toISOString() });
    expect(world.state.requests[0]?.consentGrantId).toBe(world.state.grants[1]?.id);
  });

  it("rule 1: a grant naming a different account does not cover the link", async () => {
    const token = await agreed();
    const grant = world.state.grants[0] as NonNullable<(typeof world.state.grants)[0]>;
    world.state.grants[0] = { ...grant, grantedBy: grant.grantedBy.replace(ACCOUNT_A, "acct_otherotherotherother00") };
    expect(await (await send(linkRequest(token))).text()).toContain(escapeHtml(copy.AGREE_BUTTON));
  });

  it("rule 1: a grant of another tenant does not cover the link", async () => {
    const token = await agreed();
    world.state.grants[0] = { ...(world.state.grants[0] as NonNullable<(typeof world.state.grants)[0]>), tenantId: TENANT_B, slug: "beta-plumbing" };
    expect(await (await send(linkRequest(token))).text()).toContain(escapeHtml(copy.AGREE_BUTTON));
  });

  it("rule 1: a grant under an older wording version shows the consent again and the new grant cites the current version", async () => {
    const token = await agreed();
    const grant = world.state.grants[0] as NonNullable<(typeof world.state.grants)[0]>;
    const evidence = JSON.parse(grant.evidence) as { wordingVersion: number };
    // A well-formed grant under a version that is not the current one (a later
    // one here): it does not cover. The earlier, real case, a version 1 grant
    // once version 2 is current, is the W4 test below.
    world.state.grants[0] = { ...grant, evidence: JSON.stringify({ ...evidence, wordingVersion: copy.PHOTO_CONSENT_WORDING_VERSION + 1 }) };
    expect(await (await send(linkRequest(token))).text()).toContain(escapeHtml(copy.AGREE_BUTTON));
    await send(stepPost(token, "agree"));
    expect(parseConsentEvidence(world.state.grants[1]?.evidence as string)?.wordingVersion).toBe(copy.PHOTO_CONSENT_WORDING_VERSION);
  });

  it("W4 (ruling 2026-09-27): a version 1 grant does not skip the consent once version 2 is current, and its photos keep their version 1 grant", async () => {
    expect(copy.PHOTO_CONSENT_WORDING_VERSION).toBe(2);
    const token = await agreed();
    // A photo sent under the link's grant while that grant was current.
    expect((await send(formPost(token, "crew", await syntheticImage("jpeg", 1200, 900, 100)))).status).toBe(200);
    const grant = world.state.grants[0] as NonNullable<(typeof world.state.grants)[0]>;
    // Rewind the grant to what a version 1 Agree recorded: version 1 and the
    // version 1 text, "Northlight" where version 2 says "CustomerReady". The
    // world is now a version 1 grant with one photo on it, after the bump.
    const v1Text = renderedConsentText("Alpha Roofing").replace("CustomerReady", "Northlight");
    expect(v1Text).not.toBe(renderedConsentText("Alpha Roofing"));
    world.state.grants[0] = { ...grant, evidence: JSON.stringify({ wordingVersion: 1, text: v1Text, button: copy.AGREE_BUTTON }) };
    const v1Grant = structuredClone(world.state.grants[0]);
    const v1Media = structuredClone(world.state.media[0]);
    expect(v1Media?.consentGrantId).toBe(grant.id);

    // Rule 1: the reopened link asks again, and no byte lands until Agree.
    const html = await (await send(linkRequest(token))).text();
    expect(html).toContain(escapeHtml(copy.AGREE_BUTTON));
    expect(html).not.toContain(escapeHtml(copy.WELCOME_BACK));
    const puts = world.bytes.puts;
    expect((await send(formPost(token, "owner", await syntheticImage("jpeg", 1210, 900, 100)))).status).toBe(409);
    expect(world.bytes.puts).toBe(puts);

    // Agree writes a new version 2 grant; the version 1 grant row and the
    // version 1 photo's grant id are never rewritten (ADR-0004, rule 3).
    await send(stepPost(token, "agree"));
    expect(world.state.grants).toHaveLength(2);
    expect(world.state.grants[0]).toEqual(v1Grant);
    expect(parseConsentEvidence(world.state.grants[1]?.evidence as string)).toEqual({
      wordingVersion: 2,
      text: renderedConsentText("Alpha Roofing"),
      button: copy.AGREE_BUTTON,
    });
    expect(world.state.requests[0]?.consentGrantId).toBe(world.state.grants[1]?.id);
    expect(world.state.media[0]).toEqual(v1Media);

    expect((await send(formPost(token, "owner", await syntheticImage("jpeg", 1210, 900, 100)))).status).toBe(200);
    expect(world.state.media.map((m) => m.consentGrantId)).toEqual([grant.id, world.state.grants[1]?.id]);
  });

  it("rule 2: a business name change alone does not ask again", async () => {
    const token = await agreed();
    world.tenants.set("alpha-roofing", { ...(world.tenants.get("alpha-roofing") as WorldTenant), business: "Alpha Roofing and Siding" });
    const html = await (await send(linkRequest(token))).text();
    expect(html).not.toContain(escapeHtml(copy.AGREE_BUTTON));
    expect(world.state.grants).toHaveLength(1);
  });

  it("rule 3: each photo keeps the grant in force when it was sent, after a new grant too", async () => {
    const token = await agreed();
    await send(formPost(token, "crew", await syntheticImage("jpeg", 1200, 900, 100)));
    const first = world.state.grants[0]?.id;
    world.state.grants[0] = { ...(world.state.grants[0] as NonNullable<(typeof world.state.grants)[0]>), revokedAt: world.now.toISOString() };
    await send(stepPost(token, "agree"));
    await send(formPost(token, "owner", await syntheticImage("jpeg", 1210, 900, 100)));
    const second = world.state.grants[1]?.id;
    expect(world.state.media.map((m) => m.consentGrantId)).toEqual([first, second]);
  });
});

// ------------------------------------------------------------------- caps

describe("the caps, checked before the body", () => {
  it("3 per slot: the fourth is refused with no put", async () => {
    const token = await agreed();
    for (let i = 0; i < 3; i += 1) expect((await send(formPost(token, "crew", await syntheticImage("jpeg", 1000 + i, 800, 10)))).status).toBe(200);
    expect(world.bytes.puts).toBe(3);
    const html = await (await send(formPost(token, "crew", await syntheticImage("jpeg", 1010, 800, 10)))).text();
    expect(html).toContain(escapeHtml(copy.REFUSAL_LINES.slot_full));
    expect(world.bytes.puts).toBe(3);
  });

  it("24 per link: the 24th fills it, the link then answers only I'm done, and the done tap closes it", async () => {
    const token = await agreed();
    const slots = world.state.requests[0] ? ["job1_before", "job1_after", "job2_before", "job2_after", "job3_before", "job3_after", "crew", "owner"] : [];
    let n = 0;
    let last = "";
    for (const slot of slots) {
      for (let i = 0; i < 3; i += 1) {
        n += 1;
        last = await (await send(formPost(token, slot, await syntheticImage("jpeg", 800 + n, 760, 100)))).text();
      }
    }
    expect(world.state.media).toHaveLength(24);
    expect(last).toContain(escapeHtml(copy.REFUSAL_LINES.link_full));
    expect(last).not.toContain('type="file"');
    expect((await send(linkRequest(token))).status).toBe(404);
    expect((await send(formPost(token, "crew", await syntheticImage("jpeg", 900, 760, 100)))).status).toBe(404);
    const done = await send(stepPost(token, "done"));
    expect(done.status).toBe(200);
    expect(await done.text()).toContain(escapeHtml(copy.DONE_HEADING));
    expect(world.state.requests[0]?.completedAt).not.toBeNull();
  }, 30_000);

  it("60 live per tenant: refused with no put", async () => {
    const token = await agreed();
    for (let i = 0; i < 60; i += 1) {
      world.state.media.push({
        id: `10000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
        tenantId: TENANT_A,
        slug: "alpha-roofing",
        slot: "crew",
        storagePath: "x",
        altText: "x",
        license: "owner_upload",
        reviewStatus: i % 2 ? "pending" : "approved",
        reviewedAt: null,
        reviewedBy: null,
        consentGrantId: "g",
        photoRequestId: "old-link",
        width: 1000,
        height: 800,
        bytes: 1,
        contentSha256: `f${String(i).padStart(63, "0")}`,
        clientUploadId: null,
        createdAt: world.now.toISOString(),
      });
    }
    const html = await (await send(formPost(token, "crew", await syntheticImage("jpeg")))).text();
    expect(html).toContain(escapeHtml(copy.REFUSAL_LINES.business_full));
    expect(world.bytes.puts).toBe(0);
  });

  it("uploads switched off: 503 before the body is read, nothing stored", async () => {
    const token = await agreed();
    world.deps = () => ({
      tables: world.tables,
      tenant: world.tenant,
      bytes: () => {
        throw new OwnerStorageNotWiredError();
      },
      now: () => world.now,
    });
    const res = await send(formPost(token, "crew", await syntheticImage("jpeg")));
    expect(res.status).toBe(503);
    expect(await res.text()).toContain(escapeHtml(copy.UNAVAILABLE_HEADING));
    expect(world.state.media).toHaveLength(0);
  });
});

// --------------------------------------------------------- body and files

function pngHeaderOnly(width: number, height: number): Uint8Array {
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body) >>> 0);
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const idat = deflateSync(Buffer.alloc(64));
  return new Uint8Array(
    Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", idat), chunk("IEND", Buffer.alloc(0))]),
  );
}

describe("the body and the file boundary", () => {
  it("a form body over 4 MB is refused while streaming, nothing stored", async () => {
    const token = await agreed();
    const big = new Uint8Array(4 * 1024 * 1024 + 64 * 1024);
    big.set([0xff, 0xd8, 0xff]);
    const html = await (await send(formPost(token, "crew", big))).text();
    expect(html).toContain(escapeHtml(copy.REFUSAL_LINES.too_big_to_send));
    expect(world.bytes.puts).toBe(0);
  });

  it("a form body over the cap is refused on its size even when the file inside is under 4 MB", async () => {
    const token = await agreed();
    const form = new FormData();
    form.set("photo", new Blob([new Uint8Array(await syntheticImage("jpeg"))], { type: "image/jpeg" }), "IMG_0002.JPG");
    form.set("padding", "x".repeat(4 * 1024 * 1024 + 32 * 1024));
    const html = await (await send(linkRequest(token, { method: "POST", query: "?step=photo&slot=crew", body: form }))).text();
    expect(html).toContain(escapeHtml(copy.REFUSAL_LINES.too_big_to_send));
    expect(world.bytes.puts).toBe(0);
  });

  it("the streaming read stops at the cap without draining the body", async () => {
    let pulled = 0;
    const chunk = new Uint8Array(64 * 1024);
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          pulled += chunk.byteLength;
          if (pulled > 64 * 1024 * 1024) controller.close();
          else controller.enqueue(chunk);
        },
      },
      { highWaterMark: 0 },
    );
    const req = new Request("http://localhost:3000/x", { method: "POST", body, duplex: "half" } as RequestInit);
    expect(await readCapped(req, 4 * 1024 * 1024)).toBe("too_big");
    expect(pulled).toBeLessThanOrEqual(4 * 1024 * 1024 + 2 * chunk.byteLength);
  });

  it("a raw body over 4 MB is refused on the declared length", async () => {
    const token = await agreed();
    const res = await send(
      linkRequest(token, { method: "POST", query: "?step=photo&slot=crew", body: new Uint8Array(10), headers: { "content-type": "image/jpeg", "content-length": String(5 * 1024 * 1024) } }),
    );
    expect(res.status).toBe(413);
    expect(world.bytes.puts).toBe(0);
  });

  it("a post with no file says so and stores nothing", async () => {
    const token = await agreed();
    const form = new FormData();
    form.set("note", "x");
    const html = await (await send(linkRequest(token, { method: "POST", query: "?step=photo&slot=crew", body: form }))).text();
    expect(html).toContain(escapeHtml(copy.REFUSAL_LINES.no_file));
    expect(world.state.media).toHaveLength(0);
  });

  it("hostile files: HTML named .jpg, SVG, GIF and a 30000 px PNG are refused and nothing is stored", async () => {
    const token = await agreed();
    const sharp = (await import("sharp")).default;
    const gif = new Uint8Array(await sharp({ create: { width: 900, height: 900, channels: 3, background: "#888" } }).gif().toBuffer());
    const cases: [string, Uint8Array, string][] = [
      ["html as jpg", new TextEncoder().encode("<!doctype html><script>alert(1)</script>"), copy.REFUSAL_LINES.not_a_photo],
      ["svg", new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="900" height="900"/>'), copy.REFUSAL_LINES.not_a_photo],
      ["gif", gif, copy.REFUSAL_LINES.not_a_photo],
      ["30000 px png", pngHeaderOnly(30000, 30000), copy.REFUSAL_LINES.too_many_pixels],
    ];
    for (const [name, bytes, line] of cases) {
      const html = await (await send(formPost(token, "crew", bytes, "photo.jpg"))).text();
      expect(html, name).toContain(escapeHtml(line));
    }
    expect(world.bytes.objects.size).toBe(0);
    expect(world.state.media).toHaveLength(0);
  });

  it("a small image is refused with the too-small line", async () => {
    const token = await agreed();
    const html = await (await send(formPost(token, "crew", await syntheticImage("jpeg", 640, 480)))).text();
    expect(html).toContain(escapeHtml(copy.REFUSAL_LINES.too_small));
    expect(world.state.media).toHaveLength(0);
  });

  it("a polyglot's payload does not survive the re-encode", async () => {
    const token = await agreed();
    const jpeg = await syntheticImage("jpeg");
    const payload = new TextEncoder().encode("<script>alert('polyglot')</script>");
    const polyglot = new Uint8Array(jpeg.length + payload.length);
    polyglot.set(jpeg);
    polyglot.set(payload, jpeg.length);
    expect((await send(formPost(token, "crew", polyglot))).status).toBe(200);
    const stored = world.bytes.get(world.state.media[0]?.storagePath as string) as Uint8Array;
    expect(Buffer.from(stored).includes("polyglot")).toBe(false);
  });

  it("a slot id outside the pack's allowlist is refused before the body, nothing stored", async () => {
    const token = await agreed();
    const res = await send(formPost(token, "../../beta/crew", await syntheticImage("jpeg")));
    expect(res.status).toBe(400);
    expect(world.bytes.puts).toBe(0);
    // A slot of another pack is foreign too: trades_replacement has no "truck".
    expect((await send(formPost(token, "truck", await syntheticImage("jpeg")))).status).toBe(400);
  });

  it("the same photo twice is one row, and the second stores nothing", async () => {
    const token = await agreed();
    const photo = await syntheticImage("jpeg");
    await send(formPost(token, "crew", photo));
    const html = await (await send(formPost(token, "owner", photo))).text();
    expect(html).toContain(escapeHtml(copy.REFUSAL_LINES.duplicate));
    expect(world.state.media).toHaveLength(1);
    expect(world.bytes.puts).toBe(1);
  });
});

// ------------------------------------------------------------ U3, no GPS

async function assertNoMetadata(stored: Uint8Array): Promise<void> {
  const buf = Buffer.from(stored);
  expect(buf.includes(GPS_MARKER)).toBe(false);
  expect(buf.includes(EXIF_MARKER)).toBe(false);
  const meta = await readStockMetadata(stored);
  expect(meta).toMatchObject({ hasExif: false, hasIcc: false, hasIptc: false, photographerName: null, pageUrl: null, format: "jpeg" });
  const sharp = (await import("sharp")).default;
  const raw = await sharp(stored).metadata();
  expect(raw.exif).toBeUndefined();
  expect(raw.xmp).toBeUndefined();
}

describe("U3: a JPEG carrying GPS is stored with no metadata at all, by both paths", () => {
  it("the input really carries GPS and EXIF", async () => {
    const input = Buffer.from(await gpsJpeg());
    expect(input.includes(GPS_MARKER)).toBe(true);
    expect(((await (await import("sharp")).default(input).metadata()).exif ?? Buffer.alloc(0)).length).toBeGreaterThan(0);
  });

  it("the plain form path", async () => {
    const token = await agreed();
    expect((await send(formPost(token, "crew", await gpsJpeg()))).status).toBe(200);
    await assertNoMetadata(world.bytes.get(world.state.media[0]?.storagePath as string) as Uint8Array);
  });

  it("the JavaScript path (raw body, retry key recorded)", async () => {
    const token = await agreed();
    const res = await send(rawPost(token, "crew", await gpsJpeg(1600, 1200, 30), "retry-key-0001"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ result: "sent", line: copy.SENT });
    expect(world.state.media[0]?.clientUploadId).toBe("retry-key-0001");
    await assertNoMetadata(world.bytes.get(world.state.media[0]?.storagePath as string) as Uint8Array);
  });
});

// --------------------------------------------------------- tenant fence

describe("a link for tenant A never writes under B", () => {
  it("A's uploads land in A's rows and A's prefix only, and B's link shows none of them", async () => {
    const a = await agreed("alpha-roofing", 7);
    const b = await agreed("beta-plumbing", 9);
    await send(formPost(a, "crew", await syntheticImage("jpeg", 1200, 900, 100)));
    await send(formPost(a, "owner", await syntheticImage("jpeg", 1220, 900, 100)));
    expect(world.state.media.every((m) => m.tenantId === TENANT_A && m.slug === "alpha-roofing")).toBe(true);
    expect([...world.bytes.objects.keys()].every((k) => k.startsWith(`owner-photos/${TENANT_A}/`))).toBe(true);
    const bPage = await (await send(linkRequest(b))).text();
    expect(bPage).toContain("Beta Plumbing");
    expect(bPage).not.toContain(escapeHtml(copy.SENT));
    expect(bPage).toContain(escapeHtml(copy.progressLine(0, 3)));
  });
});

// ---------------------------------------------------- done, single use

describe("I'm done closes the link for good", () => {
  it("asks once when required rows are empty, then closes; every later use is the dead page", async () => {
    const token = await agreed();
    await send(formPost(token, "crew", await syntheticImage("jpeg")));
    const confirm = await (await send(stepPost(token, "done"))).text();
    expect(confirm).toContain(escapeHtml(copy.finishAnywayLine(1, 6)));
    expect(world.state.requests[0]?.completedAt).toBeNull();
    const done = await send(stepPost(token, "done", "&confirm=1"));
    expect(await done.text()).toContain(escapeHtml(copy.DONE_HEADING));
    expect(world.state.requests[0]?.completedAt).not.toBeNull();
    for (const req of [linkRequest(token), stepPost(token, "agree"), formPost(token, "owner", await syntheticImage("jpeg", 1230, 900, 100))]) {
      expect((await send(req)).status).toBe(404);
    }
    expect(world.state.media).toHaveLength(1);
  });

  it("the done page keeps the email sentence the ruling keeps", async () => {
    const token = await agreed();
    const html = await (await send(stepPost(token, "done", "&confirm=1"))).text();
    expect(html).toContain("We&#39;ll email you when they&#39;re up.");
  });
});

// ----------------------------------------------------------- the page

describe("the page itself", () => {
  it("carries the headers on live pages and refusals alike, and never echoes the token", async () => {
    const token = await mint();
    const pages = [await send(linkRequest(token)), await send(stepPost(token, "agree")), await send(linkRequest("B".repeat(22)))];
    for (const res of pages) {
      for (const [k, v] of Object.entries(PHOTO_PAGE_HEADERS)) expect(res.headers.get(k)).toBe(v);
      expect(await res.text()).not.toContain(token);
    }
  });

  it("the CSP admits exactly the one style block and nothing third party", async () => {
    const token = await mint();
    const html = await (await send(linkRequest(token))).text();
    const style = /<style>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? "";
    const { createHash } = await import("node:crypto");
    expect(`'sha256-${createHash("sha256").update(style, "utf8").digest("base64")}'`).toBe(STYLE_HASH);
    expect(html).not.toMatch(/<script|https?:\/\//);
  });

  it("offers the camera roll: accept image/*, no capture attribute, one file per row", async () => {
    const token = await agreed();
    const html = await (await send(linkRequest(token))).text();
    expect(html).not.toContain("capture");
    expect(html).not.toContain("multiple");
    expect(html.match(/type="file"/g)).toHaveLength(8);
    expect(html.match(/accept="image\/\*"/g)).toHaveLength(8);
    expect(html).toContain(escapeHtml(copy.LOCATION_SMALL_PRINT));
  });

  it("the consent screen shows the approved text and not the location line", async () => {
    const token = await mint();
    const html = await (await send(linkRequest(token))).text();
    expect(html).toContain("Every photo you send us stays yours.");
    expect(html).toContain("Alpha Roofing&#39;s website");
    expect(html).not.toContain(escapeHtml(copy.LOCATION_SMALL_PRINT));
  });
});
