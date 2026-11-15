import { beforeEach, describe, expect, it } from "vitest";
import { ownerVariantPath } from "@/lib/providers/storage/paths";
import { controlOrigin, runPhotoLinkCli, type PhotoLinkCliDeps } from "./cli";
import { REAL_OWNER_LINK_CONDITIONS } from "./copy";
import { watchedReplyTo, type PhotoEmailMessage, type PhotoEmailSender } from "./email";
import { handlePhotoLinkRequest } from "./handler";
import type { PromoteDeps } from "./promote";
import { OwnerReviewNotWiredError } from "./review-tables";
import { fixedRandom, formPost, photoWorld, sendOwnerPhotos, stepPost, syntheticImage, TENANT_A, type PhotoWorld } from "./testing";

// scripts/photo-link.ts: mint (the URL printed exactly once, nothing else
// secret), the real-owner gate, revoke, and U2's withdraw.

let world: PhotoWorld;
let out: string[];
let err: string[];
const io = { out: (l: string) => out.push(l), err: (l: string) => err.push(l) };

function deps(overrides: Partial<PhotoLinkCliDeps> = {}): PhotoLinkCliDeps {
  return {
    backend: "files",
    env: {},
    tables: () => world.tables,
    tenant: world.tenant,
    bytes: () => world.bytesStore,
    now: () => world.now,
    random: fixedRandom(5),
    ...overrides,
  };
}

beforeEach(() => {
  world = photoWorld();
  out = [];
  err = [];
});

describe("mint", () => {
  it("prints the URL exactly once, on one line, and the token nowhere else", async () => {
    expect(await runPhotoLinkCli(["alpha-roofing", "--origin", "http://localhost:3000"], io, deps())).toBe(0);
    const token = Buffer.from(new Uint8Array(16).fill(5)).toString("base64url");
    const all = [...out, ...err].join("\n");
    expect(all.split(token)).toHaveLength(2);
    expect(out.filter((l) => l.startsWith("url"))).toEqual([`url       http://localhost:3000/u/${token}`]);
    expect(out[0]).toBe("minted    1 link for alpha-roofing; 0 older open links superseded");
    expect(all).not.toContain(world.state.requests[0]?.tokenSha256);
    expect(all).not.toMatch(/acct_|Alpha Roofing|@/);
  });

  it("the printed URL opens the upload page through the handler", async () => {
    await runPhotoLinkCli(["alpha-roofing", "--origin", "http://localhost:3000"], io, deps());
    const url = new URL((out.find((l) => l.startsWith("url")) as string).slice(10));
    const token = url.pathname.split("/").pop() as string;
    const res = await handlePhotoLinkRequest(new Request(`http://localhost:3000/control/u/${token}`, { headers: { host: "localhost:3000" } }), token, () => world.deps());
    expect(res.status).toBe(200);
  });

  it("refuses an unclaimed tenant with exit 1 and prints no URL", async () => {
    world.tenants.set("gamma-prospect", { tenantId: "c3333333-3333-4333-8333-333333333333", accountId: null, state: "none", pack: "trades_replacement", business: "Gamma" });
    expect(await runPhotoLinkCli(["gamma-prospect"], io, deps())).toBe(1);
    expect(err.join("\n")).toContain("not claimed");
    expect(out.join("\n")).not.toContain("/u/");
    expect(world.state.requests).toHaveLength(0);
  });

  it("against the database, refuses while the real-owner gate is shut, unless the operator says it is not for a real owner", async () => {
    expect(await runPhotoLinkCli(["alpha-roofing"], io, deps({ backend: "postgres", realOwnerConditionsMet: () => false }))).toBe(1);
    expect(err.join("\n")).toContain("INV-14 ruling's conditions are unmet");
    expect(err.join("\n")).toContain("a delivered link email with a watched reply-to (U2, U7)");
    expect(out.join("\n")).not.toContain("/u/");
    expect(world.state.requests).toHaveLength(0);
  });

  it("against the database, with U2, U7 and G1 met, a real owner's link passes the gate and is only emailed, never printed", async () => {
    const { sender, sent } = recording();
    const code = await runPhotoLinkCli(
      ["alpha-roofing"],
      io,
      deps({ backend: "postgres", linkMail: { sender, replyTo: REPLY_TO, recipient: async () => OWNER } }),
    );
    expect(code).toBe(0);
    expect(err.join("\n")).not.toContain("refused");
    expect(world.state.requests).toHaveLength(1);
    expect(sent).toHaveLength(1);
    expect(out.join("\n")).not.toContain("/u/");
  });

  it("against the database a link is only emailed, never printed: without a sender, reply-to or address nothing is minted", async () => {
    const { sender } = recording();
    for (const linkMail of [
      undefined,
      { sender: null, replyTo: REPLY_TO, recipient: async () => OWNER },
      { sender, replyTo: null, recipient: async () => OWNER },
      { sender, replyTo: REPLY_TO, recipient: async () => null },
    ]) {
      err = [];
      out = [];
      const code = await runPhotoLinkCli(["alpha-roofing", "--not-a-real-owner"], io, deps({ backend: "postgres", ...(linkMail ? { linkMail } : {}) }));
      expect(code).toBe(1);
      expect(err.join("\n")).toContain("never printed");
      expect(out.filter((l) => l.startsWith("url"))).toEqual([]);
      expect(world.state.requests).toHaveLength(0);
    }
  });

  it("against the database with a sender, the test-tenant mint emails the link and prints no URL", async () => {
    const { sender, sent } = recording();
    const code = await runPhotoLinkCli(
      ["alpha-roofing", "--not-a-real-owner"],
      io,
      deps({ backend: "postgres", linkMail: { sender, replyTo: REPLY_TO, recipient: async () => OWNER } }),
    );
    expect(code).toBe(0);
    expect(out.join("\n")).toContain("do not send this link to a customer");
    expect(sent).toHaveLength(1);
    expect(sent[0]!.replyTo).toBe(REPLY_TO);
    expect([...out, ...err].join("\n")).not.toContain(TOKEN);
    expect(world.state.requests).toHaveLength(1);
  });

  it("the origin comes from the flag, then NORTHLIGHT_CONTROL_ORIGIN, then CONTROL_DOMAIN, and must be a bare origin", () => {
    expect(controlOrigin(undefined, {})).toBe("https://customerready.app");
    expect(controlOrigin(undefined, { CONTROL_DOMAIN: " " })).toBe("https://customerready.app");
    expect(controlOrigin(undefined, { CONTROL_DOMAIN: "customerready.app" })).toBe("https://customerready.app");
    expect(controlOrigin(undefined, { CONTROL_DOMAIN: "app.example.com" })).toBe("https://app.example.com");
    expect(controlOrigin(undefined, { NORTHLIGHT_CONTROL_ORIGIN: "http://localhost:3000" })).toBe("http://localhost:3000");
    expect(controlOrigin("https://x.example/path", {})).toBeNull();
    expect(controlOrigin("javascript:alert(1)", {})).toBeNull();
  });

  it("usage errors exit 2", async () => {
    expect(await runPhotoLinkCli([], io, deps())).toBe(2);
    expect(await runPhotoLinkCli(["Bad Slug"], io, deps())).toBe(2);
    expect(await runPhotoLinkCli(["alpha-roofing", "--bogus"], io, deps())).toBe(2);
    expect(await runPhotoLinkCli(["alpha-roofing", "--origin", "ftp://x"], io, deps())).toBe(2);
  });
});

describe("revoke", () => {
  it("kills the open link", async () => {
    await runPhotoLinkCli(["alpha-roofing"], io, deps());
    out = [];
    expect(await runPhotoLinkCli(["alpha-roofing", "--revoke"], io, deps())).toBe(0);
    expect(out).toEqual(["revoked   1 open link"]);
    expect(world.state.requests[0]?.revokedAt).not.toBeNull();
  });
});

describe("U2: the operator withdraw removes the stored object and marks the row withdrawn", () => {
  // Nothing served: B4's promote does not run and the withdraw only records
  // (withdraw.test.ts runs it against a served site).
  const withdrawDeps = (): PhotoLinkCliDeps =>
    deps({
      promote: (): PromoteDeps => ({
        tables: world.tables,
        review: world.review,
        bytes: world.bytes,
        sites: {
          readServed: async () => null,
          promote: async () => {
            throw new Error("the promote ran with nothing served");
          },
          recordFailure: async () => undefined,
        },
        prospect: async () => null,
        recipient: async () => OWNER,
        siteLink: async () => "https://alpha-roofing.customerready.app/?k=t",
        email: null,
        replyTo: null,
        now: () => world.now,
      }),
    });

  async function uploaded(): Promise<{ mediaId: string; path: string }> {
    await runPhotoLinkCli(["alpha-roofing"], io, deps());
    const token = Buffer.from(new Uint8Array(16).fill(5)).toString("base64url");
    const send = (req: Request) => handlePhotoLinkRequest(req, token, () => world.deps());
    await send(stepPost(token, "agree"));
    expect((await send(formPost(token, "crew", await syntheticImage("jpeg")))).status).toBe(200);
    const media = world.state.media[0];
    return { mediaId: media?.id as string, path: media?.storagePath as string };
  }

  it("bytes gone, row withdrawn with the operator's name, and a rerun is harmless", async () => {
    const { mediaId, path } = await uploaded();
    expect(world.bytes.get(path)).not.toBeNull();
    out = [];
    expect(await runPhotoLinkCli(["alpha-roofing", "--withdraw", mediaId, "--operator", "Brendan Operator"], io, withdrawDeps())).toBe(0);
    expect(world.bytes.get(path)).toBeNull();
    expect(world.state.media[0]).toMatchObject({ reviewStatus: "withdrawn", reviewedBy: "Brendan Operator", tenantId: TENANT_A });
    expect(out).toEqual([
      "withdrawn 1 photo: stored objects removed, rows marked withdrawn",
      "recorded  nothing is served for alpha-roofing, so no page carries the photo; the withdrawal is recorded",
    ]);
    out = [];
    expect(await runPhotoLinkCli(["alpha-roofing", "--withdraw", mediaId, "--operator", "Brendan Operator"], io, withdrawDeps())).toBe(0);
    expect(out[0]).toBe("already   1 photo withdrawn (stored objects removed again)");
    expect(world.state.media[0]?.reviewStatus).toBe("withdrawn");
  });

  it("B4: with the promote not wired, the withdraw exits 3 before touching a byte or a row", async () => {
    const { mediaId, path } = await uploaded();
    expect(await runPhotoLinkCli(["alpha-roofing", "--withdraw", mediaId, "--operator", "Brendan Operator"], io, deps())).toBe(3);
    expect(err.join("\n")).toContain("the promote is not wired in this process");
    expect(world.bytes.get(path)).not.toBeNull();
    expect(world.state.media[0]?.reviewStatus).toBe("pending");
  });

  it("refuses without a named operator, and never reaches another tenant's photo", async () => {
    const { mediaId, path } = await uploaded();
    expect(await runPhotoLinkCli(["alpha-roofing", "--withdraw", mediaId], io, withdrawDeps())).toBe(2);
    expect(await runPhotoLinkCli(["alpha-roofing", "--withdraw", mediaId, "--operator", "cli"], io, withdrawDeps())).toBe(2);
    out = [];
    expect(await runPhotoLinkCli(["beta-plumbing", "--withdraw", mediaId, "--operator", "Brendan Operator"], io, withdrawDeps())).toBe(1);
    expect(out.join("\n")).toContain("not found 1 id");
    expect(world.bytes.get(path)).not.toBeNull();
    expect(world.state.media[0]?.reviewStatus).toBe("pending");
  });
});

// ------------------------------------------------------------- slice B

const REPLY_TO = "photos@northlight.test";
const OWNER = "owner@alpha-roofing.test";
const TOKEN = Buffer.from(new Uint8Array(16).fill(5)).toString("base64url");

function recording(): { sender: PhotoEmailSender; sent: PhotoEmailMessage[] } {
  const sent: PhotoEmailMessage[] = [];
  return {
    sent,
    sender: {
      async send(message) {
        sent.push(message);
      },
    },
  };
}

describe("the link email (U2: the watched reply-to on the send; U7: spec 9.7's recommended variant)", () => {
  it("goes to the account address with the watched reply-to, word for word the recommended email, and the link is not printed", async () => {
    const { sender, sent } = recording();
    const code = await runPhotoLinkCli(
      ["alpha-roofing", "--origin", "http://localhost:3000"],
      io,
      deps({ linkMail: { sender, replyTo: REPLY_TO, recipient: async () => OWNER } }),
    );
    expect(code).toBe(0);
    expect(sent).toHaveLength(1);
    const [message] = sent;
    expect(message!.template).toBe("photo_link");
    expect(message!.to).toBe(OWNER);
    expect(message!.replyTo).toBe(REPLY_TO);
    if (message!.template !== "photo_link") throw new Error("template");
    expect(message!.data.subject).toBe("Photos for your site");
    // docs/copy-funnel-spec.md 9.7, "Recommended, 31 words", pinned here.
    expect(message!.data.text).toBe(
      [
        "Hi, here's the link to send photos for Alpha Roofing's site from your phone:",
        `http://localhost:3000/u/${TOKEN}`,
        "Every photo you send us stays yours, and nothing goes up until I've looked at it.",
        "Brendan",
        "CustomerReady, a product of The North.",
      ].join("\n\n"),
    );
    // The alternate is not sent (the INV-14 ruling).
    expect(message!.data.text).not.toContain("fills the empty photo frames");
    const printed = [...out, ...err].join("\n");
    expect(printed).not.toContain(TOKEN);
    expect(out.filter((l) => l.startsWith("url"))).toEqual([]);
    expect(out).toContain(`emailed   the link to the account address at alpha-roofing.test, reply-to ${REPLY_TO}`);
    expect(printed).not.toContain(OWNER);
  });

  it("with no watched reply-to configured, nothing is sent and the link is printed once, as in slice A", async () => {
    const { sender, sent } = recording();
    expect(await runPhotoLinkCli(["alpha-roofing"], io, deps({ linkMail: { sender, replyTo: null, recipient: async () => OWNER } }))).toBe(0);
    expect(sent).toEqual([]);
    expect(out.join("\n")).toContain("NORTHLIGHT_REPLY_TO is not set to a watched inbox");
    expect(out.filter((l) => l.startsWith("url"))).toHaveLength(1);
  });

  it("with no account address, or no sender, the link is printed and nothing is sent", async () => {
    const { sender, sent } = recording();
    await runPhotoLinkCli(["alpha-roofing"], io, deps({ linkMail: { sender, replyTo: REPLY_TO, recipient: async () => null } }));
    expect(sent).toEqual([]);
    expect(out.join("\n")).toContain("the claimed account has no email address");
    out = [];
    await runPhotoLinkCli(["alpha-roofing"], io, deps({ random: fixedRandom(6), linkMail: { sender: null, replyTo: REPLY_TO, recipient: async () => OWNER } }));
    expect(out.join("\n")).toContain("no transactional sender carries the link email yet");
  });

  it("a send that fails prints neither the link nor a URL, and exits 3", async () => {
    const failing: PhotoEmailSender = {
      async send() {
        throw new Error("provider down");
      },
    };
    expect(await runPhotoLinkCli(["alpha-roofing"], io, deps({ linkMail: { sender: failing, replyTo: REPLY_TO, recipient: async () => OWNER } }))).toBe(3);
    expect([...out, ...err].join("\n")).not.toContain(TOKEN);
  });

  it("the watched reply-to is one address from NORTHLIGHT_REPLY_TO, or none", () => {
    expect(watchedReplyTo({ NORTHLIGHT_REPLY_TO: " Photos@NorthLight.test " })).toBe("photos@northlight.test");
    expect(watchedReplyTo({})).toBeNull();
    expect(watchedReplyTo({ NORTHLIGHT_REPLY_TO: "not an address" })).toBeNull();
    expect(watchedReplyTo({ NORTHLIGHT_REPLY_TO: "a@b.test, c@d.test" })).toBeNull();
  });

  it("U2 and U7 are met on the delivered proof (issue #66), G1 stays met, so the real-owner gate is open", () => {
    expect(REAL_OWNER_LINK_CONDITIONS).toEqual({ u2WatchedReplyTo: true, u7RecommendedLinkEmail: true, g1GalleryTakedownLedger: true });
  });
});

describe("approve and reject, named operator acts", () => {
  function reviewDeps(over: Partial<PhotoLinkCliDeps> = {}): PhotoLinkCliDeps {
    const noSite: PromoteDeps = {
      tables: world.tables,
      review: world.review,
      bytes: world.bytes,
      sites: { readServed: async () => null, promote: async () => ({ outcome: "stale" }), recordFailure: async () => undefined },
      prospect: async () => null,
      recipient: async () => OWNER,
      siteLink: async () => "https://alpha-roofing.customerready.app/?k=t",
      email: recording().sender,
      replyTo: REPLY_TO,
      now: () => world.now,
    };
    return deps({ review: () => world.review, reviewBytes: () => world.bytes, promote: () => noSite, ...over });
  }

  it("approve makes the variants, records the operator and time, then runs the promote (nothing served: the approval stands)", async () => {
    const { ids } = await sendOwnerPhotos(world, "alpha-roofing", ["crew"]);
    const id = ids.crew!;
    expect(await runPhotoLinkCli(["alpha-roofing", "--approve", id, "--operator", "Brendan Operator"], io, reviewDeps())).toBe(0);
    const row = world.state.media.find((m) => m.id === id)!;
    expect(row).toMatchObject({ reviewStatus: "approved", reviewedBy: "Brendan Operator", reviewedAt: world.now.toISOString() });
    for (const width of [640, 1280] as const) {
      for (const format of ["avif", "webp"] as const) expect(world.bytes.get(ownerVariantPath(row.storagePath, width, format)!)).not.toBeNull();
    }
    expect(out[0]).toBe("approved  1 photo: variants made, approval recorded");
    expect(out.join("\n")).toContain("recorded  Nothing is served yet.");

    out = [];
    expect(await runPhotoLinkCli(["alpha-roofing", "--approve", id, "--operator", "Brendan Operator"], io, reviewDeps())).toBe(0);
    expect(out.join("\n")).toContain("already   1 photo approved (variants made again)");
  });

  it("reject deletes the stored master first, then marks the row with the operator", async () => {
    const { ids } = await sendOwnerPhotos(world, "alpha-roofing", ["crew"]);
    const row = world.state.media.find((m) => m.id === ids.crew)!;
    expect(world.bytes.get(row.storagePath)).not.toBeNull();
    expect(await runPhotoLinkCli(["alpha-roofing", "--reject", row.id, "--operator", "Brendan Operator"], io, reviewDeps())).toBe(0);
    expect(world.bytes.get(row.storagePath)).toBeNull();
    expect(world.state.media.find((m) => m.id === row.id)).toMatchObject({ reviewStatus: "rejected", reviewedBy: "Brendan Operator" });
    // A rejected photo is never approved later.
    expect(await runPhotoLinkCli(["alpha-roofing", "--approve", row.id, "--operator", "Brendan Operator"], io, reviewDeps())).toBe(1);
    expect(out.join("\n")).toContain("it is rejected");
  });

  it("an approved photo is not rejected (it may be on a site: that is a withdraw), and its bytes stay", async () => {
    const { ids } = await sendOwnerPhotos(world, "alpha-roofing", ["crew"]);
    const id = ids.crew!;
    await runPhotoLinkCli(["alpha-roofing", "--approve", id, "--operator", "Brendan Operator"], io, reviewDeps());
    out = [];
    expect(await runPhotoLinkCli(["alpha-roofing", "--reject", id, "--operator", "Brendan Operator"], io, reviewDeps())).toBe(1);
    expect(out.join("\n")).toContain("take it down with --withdraw");
    const row = world.state.media.find((m) => m.id === id)!;
    expect(row.reviewStatus).toBe("approved");
    expect(world.bytes.get(row.storagePath)).not.toBeNull();
  });

  it("refuses a revoked grant, another tenant's id, and a missing operator; never touches a byte for them", async () => {
    const { ids, grantId } = await sendOwnerPhotos(world, "alpha-roofing", ["crew"]);
    const id = ids.crew!;
    expect(await runPhotoLinkCli(["alpha-roofing", "--approve", id], io, reviewDeps())).toBe(2);
    expect(await runPhotoLinkCli(["alpha-roofing", "--approve", id, "--operator", "operator"], io, reviewDeps())).toBe(2);
    out = [];
    expect(await runPhotoLinkCli(["beta-plumbing", "--approve", id, "--operator", "Brendan Operator"], io, reviewDeps())).toBe(1);
    expect(out.join("\n")).toContain("not found 1 id");
    world.state.grants = world.state.grants.map((g) => (g.id === grantId ? { ...g, revokedAt: world.now.toISOString() } : g));
    out = [];
    expect(await runPhotoLinkCli(["alpha-roofing", "--approve", id, "--operator", "Brendan Operator"], io, reviewDeps())).toBe(1);
    expect(out.join("\n")).toContain("its consent grant is revoked");
    const row = world.state.media.find((m) => m.id === id)!;
    expect(row.reviewStatus).toBe("pending");
    expect(world.bytes.get(ownerVariantPath(row.storagePath, 640, "webp")!)).toBeNull();
  });

  it("not wired: exit 3 and nothing changes; one verb at a time", async () => {
    const { ids } = await sendOwnerPhotos(world, "alpha-roofing", ["crew"]);
    const id = ids.crew!;
    const notWired = reviewDeps({
      review: () => {
        throw new OwnerReviewNotWiredError();
      },
    });
    expect(await runPhotoLinkCli(["alpha-roofing", "--approve", id, "--operator", "Brendan Operator"], io, notWired)).toBe(3);
    expect(err.join("\n")).toContain("OwnerReviewNotWiredError");
    expect(world.state.media[0]?.reviewStatus).toBe("pending");
    expect(await runPhotoLinkCli(["alpha-roofing", "--approve", id, "--operator", "Brendan Operator"], io, deps())).toBe(3);
    expect(await runPhotoLinkCli(["alpha-roofing", "--approve", "--reject", id, "--operator", "Brendan Operator"], io, reviewDeps())).toBe(2);
  });
});
