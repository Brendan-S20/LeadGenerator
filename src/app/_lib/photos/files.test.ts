import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { filesPhotoTables, loadPhotoStateFile, type PhotoFilesRoot } from "./files";
import { mintPhotoLink } from "./link";
import { photoWorld } from "./testing";

// The files backend (DATA_BACKEND=files): one JSON document, every change
// persisted, a second instance (the dev server beside the mint CLI) sees it.

let root: PhotoFilesRoot;
const tenantIds: Record<string, string> = { "alpha-roofing": "a1111111-1111-4111-8111-111111111111" };

beforeEach(() => {
  root = { photosRoot: mkdtempSync(join(tmpdir(), "nl-photos-")) };
});
afterEach(() => rmSync(root.photosRoot, { recursive: true, force: true }));

describe("filesPhotoTables", () => {
  it("persists a mint for another instance to read, and the document holds the digest, never the token", async () => {
    const world = photoWorld();
    const tables = filesPhotoTables(async (slug) => tenantIds[slug] ?? null, root);
    const outcome = await mintPhotoLink("alpha-roofing", { tables, tenant: world.tenant });
    if (outcome.kind !== "minted") throw new Error(outcome.kind);

    const other = filesPhotoTables(async (slug) => tenantIds[slug] ?? null, root);
    const digest = loadPhotoStateFile(root).requests[0]?.tokenSha256 as string;
    expect((await other.photoRequests.getByTokenSha256(digest))?.id).toBe(outcome.requestId);
    expect(readFileSync(join(root.photosRoot, "state.json"), "utf8")).not.toContain(outcome.token);
  });

  it("a refused change leaves the document as it was", async () => {
    const tables = filesPhotoTables(async (slug) => tenantIds[slug] ?? null, root);
    await expect(tables.photoRequests.markDone("alpha-roofing", "00000000-0000-4000-8000-000000000000", "2026-09-25T12:00:00.000Z")).rejects.toThrow(
      /not_found/,
    );
    await expect(
      tables.sitePhotoGrants.insert("nobody", { id: "g", grantedBy: "x", grantedAt: "2026-09-25T12:00:00.000Z", evidence: "{}" }),
    ).rejects.toThrow(/not_found/);
    expect(loadPhotoStateFile(root)).toEqual({ version: 1, requests: [], grants: [], media: [], actions: [] });
  });
});
