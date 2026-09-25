import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ReviewTables } from "./review-tables";
import {
  emptyPhotoState,
  photoTablesOverState,
  reviewTablesOverState,
  type PhotoState,
  type PhotoStateAccess,
  type TenantIdResolver,
} from "./state";
import type { PhotoTables } from "./tables";

/**
 * The files backend of the photo tables: `data/photos/state.json`, one JSON
 * document holding links (digests only), grants and owner media rows.
 * Gitignored. Phase 1, keyless dev and tests, never a deployment: the files
 * backend refuses to load on Vercel (ADR-0017 decision 2), and so does every
 * store module that selects it.
 *
 * Each call reads the document, applies one change synchronously, and writes
 * it back through a rename, so within one process no two changes interleave
 * and a crash leaves the old document or the new one, never half of either.
 * Two processes (the mint CLI and a dev server) can still race; files mode
 * accepts that, as every other files store does (ADR-0012 decision 5).
 *
 * The document never holds a token, a file name, an image byte or an
 * address: a link's digest, the ids, sizes, slots and times.
 */

export interface PhotoFilesRoot {
  readonly photosRoot: string;
}

export function defaultPhotoFilesRoot(): PhotoFilesRoot {
  return { photosRoot: process.env.NORTHLIGHT_PHOTOS_DIR ?? join(process.cwd(), "data/photos") };
}

const stateFile = (root: PhotoFilesRoot) => join(root.photosRoot, "state.json");

export function loadPhotoStateFile(root: PhotoFilesRoot = defaultPhotoFilesRoot()): PhotoState {
  const file = stateFile(root);
  if (!existsSync(file)) return emptyPhotoState();
  const parsed = JSON.parse(readFileSync(file, "utf8")) as PhotoState;
  if (parsed.version !== 1) throw new Error("data/photos/state.json: unknown version");
  // A slice A document has no action rows yet.
  parsed.actions ??= [];
  return parsed;
}

function savePhotoStateFile(state: PhotoState, root: PhotoFilesRoot): void {
  mkdirSync(root.photosRoot, { recursive: true });
  const file = stateFile(root);
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(state, null, 2), "utf8");
  renameSync(tmp, file);
}

function fileAccess(root: PhotoFilesRoot): PhotoStateAccess {
  return {
    async read(fn) {
      return fn(loadPhotoStateFile(root));
    },
    async write(fn) {
      const state = loadPhotoStateFile(root);
      const result = fn(state);
      savePhotoStateFile(state, root);
      return result;
    },
  };
}

export function filesPhotoTables(tenantIdOf: TenantIdResolver, root: PhotoFilesRoot = defaultPhotoFilesRoot()): PhotoTables {
  return photoTablesOverState(fileAccess(root), tenantIdOf);
}

/** The slice B review and site_photos action tables over the same document. */
export function filesReviewTables(tenantIdOf: TenantIdResolver, root: PhotoFilesRoot = defaultPhotoFilesRoot()): ReviewTables {
  return reviewTablesOverState(fileAccess(root), tenantIdOf);
}
