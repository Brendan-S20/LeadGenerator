import { beforeEach, describe, expect, it } from "vitest";
import { controlOrigin, runPhotoLinkCli, type PhotoLinkCliDeps } from "./cli";
import { handlePhotoLinkRequest } from "./handler";
import { fixedRandom, formPost, photoWorld, stepPost, syntheticImage, TENANT_A, type PhotoWorld } from "./testing";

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

  it("against the database, refuses while U2 and U7 are unmet, unless the operator says it is not for a real owner", async () => {
    expect(await runPhotoLinkCli(["alpha-roofing"], io, deps({ backend: "postgres" }))).toBe(1);
    expect(err.join("\n")).toContain("u2WatchedReplyTo, u7RecommendedLinkEmail");
    expect(world.state.requests).toHaveLength(0);

    out = [];
    expect(await runPhotoLinkCli(["alpha-roofing", "--not-a-real-owner"], io, deps({ backend: "postgres" }))).toBe(0);
    expect(out.join("\n")).toContain("do not send this link to a customer");
    expect(world.state.requests).toHaveLength(1);
  });

  it("the origin comes from the flag, then NORTHLIGHT_CONTROL_ORIGIN, then CONTROL_DOMAIN, and must be a bare origin", () => {
    expect(controlOrigin(undefined, {})).toBe("https://app.northlight.io");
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
    expect(await runPhotoLinkCli(["alpha-roofing", "--withdraw", mediaId, "--operator", "Brendan Operator"], io, deps())).toBe(0);
    expect(world.bytes.get(path)).toBeNull();
    expect(world.state.media[0]).toMatchObject({ reviewStatus: "withdrawn", reviewedBy: "Brendan Operator", tenantId: TENANT_A });
    expect(out[0]).toContain("withdrawn 1 photo");
    expect(await runPhotoLinkCli(["alpha-roofing", "--withdraw", mediaId, "--operator", "Brendan Operator"], io, deps())).toBe(0);
    expect(world.state.media[0]?.reviewStatus).toBe("withdrawn");
  });

  it("refuses without a named operator, and never reaches another tenant's photo", async () => {
    const { mediaId, path } = await uploaded();
    expect(await runPhotoLinkCli(["alpha-roofing", "--withdraw", mediaId], io, deps())).toBe(2);
    expect(await runPhotoLinkCli(["alpha-roofing", "--withdraw", mediaId, "--operator", "cli"], io, deps())).toBe(2);
    out = [];
    expect(await runPhotoLinkCli(["beta-plumbing", "--withdraw", mediaId, "--operator", "Brendan Operator"], io, deps())).toBe(1);
    expect(out.join("\n")).toContain("not found 1 id");
    expect(world.bytes.get(path)).not.toBeNull();
    expect(world.state.media[0]?.reviewStatus).toBe("pending");
  });
});
