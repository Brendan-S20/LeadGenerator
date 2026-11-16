import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { mintOperatorSession, OPS_SESSION_COOKIE, OPS_TOKEN_MIN_LENGTH } from "@/app/_lib/ops/gate";
import { setStockPreviewDepsForTests, type StockPreviewDeps } from "@/app/_lib/ops/stock-preview";
import type { StockPhotoRow } from "@/app/_lib/media/stock-tables";
import { GET } from "./route";

/**
 * /ops/media/stock/<id>/<file>, the operator's view of one stock library
 * photo (issue #171), at its enforcement point: the handler called the way
 * Next calls it. No layout runs in front of a route handler, so the session
 * check here is the only gate (INV-28 clause 3). Synthetic bytes only.
 */

const TOKEN = "f".repeat(OPS_TOKEN_MIN_LENGTH);
const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const WEBP = new Uint8Array([...Buffer.from("RIFF"), 0, 0, 0, 0, ...Buffer.from("WEBPVP8 "), 1, 2, 3]);

function row(n: number, status: StockPhotoRow["status"], storagePath = `stock-photos/${ID(n)}/source.jpg`): StockPhotoRow {
  return { id: ID(n), status, storagePath } as StockPhotoRow;
}

const ROWS = new Map([row(1, "pending"), row(2, "approved"), row(3, "rejected"), row(4, "withdrawn"), row(5, "pending", `stock-photos/${ID(9)}/source.jpg`)].map((r) => [r.id, r]));
const reads: string[] = [];
let readFails = false;

const deps: StockPreviewDeps = {
  tables: { stockPhotos: { getById: async (id: string) => ROWS.get(id) ?? null } as unknown as StockPreviewDeps["tables"]["stockPhotos"] },
  bytes: {
    async read(path: string) {
      reads.push(path);
      if (readFails) throw new Error("storage down");
      return { contentType: "image/webp", bytes: WEBP };
    },
  },
};

let savedToken: string | undefined;
beforeEach(() => {
  savedToken = process.env.OPS_TOKEN;
  process.env.OPS_TOKEN = TOKEN;
  reads.length = 0;
  readFails = false;
  setStockPreviewDepsForTests(deps);
});
afterEach(() => {
  setStockPreviewDepsForTests(null);
  if (savedToken === undefined) delete process.env.OPS_TOKEN;
  else process.env.OPS_TOKEN = savedToken;
});

function session(): string {
  const s = mintOperatorSession({ now: new Date(), env: { OPS_TOKEN: TOKEN } });
  if (s === null) throw new Error("expected a session");
  return s.value;
}

async function get(id: string, file: string, cookie?: string) {
  const req = new NextRequest(`http://localhost/control/ops/media/stock/${id}/${file}`, {
    headers: cookie === undefined ? {} : { cookie: `${OPS_SESSION_COOKIE}=${cookie}` },
  });
  return GET(req, { params: Promise.resolve({ id, file }) });
}

describe("/ops/media/stock/<id>/<file>", () => {
  it("refuses with no session, a forged one, and reads nothing", async () => {
    for (const cookie of [undefined, "forged.value"]) {
      const res = await get(ID(1), "640.webp", cookie);
      expect(res.status).toBe(404);
      expect(res.headers.get("cache-control")).toBe("no-store, private");
      expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    }
    expect(reads).toEqual([]);
  });

  it("serves a pending, approved or withdrawn photo's WebP variant from our own bucket", async () => {
    for (const [n, file] of [[1, "640.webp"], [2, "1280.webp"], [4, "1920.webp"]] as const) {
      const res = await get(ID(n), file, session());
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("image/webp");
      expect(res.headers.get("cross-origin-resource-policy")).toBe("same-origin");
      expect(res.headers.get("cache-control")).toBe("no-store, private");
    }
    expect(reads).toEqual([`stock-photos/${ID(1)}/640.webp`, `stock-photos/${ID(2)}/1280.webp`, `stock-photos/${ID(4)}/1920.webp`]);
  });

  it("refuses a rejected photo, an unknown id, the master, any other file, and a path not under the row's own id, before any read", async () => {
    const s = session();
    for (const [id, file] of [
      [ID(3), "640.webp"],
      [ID(8), "640.webp"],
      [ID(1), "source.jpg"],
      [ID(1), "640.avif"],
      [ID(1), "../x"],
      ["NOT-A-UUID", "640.webp"],
      [ID(5), "640.webp"],
    ] as const) {
      expect((await get(id, file, s)).status, `${id}/${file}`).toBe(404);
    }
    expect(reads).toEqual([]);
  });

  it("answers a storage failure with 503, never a 200", async () => {
    readFails = true;
    const res = await get(ID(1), "640.webp", session());
    expect(res.status).toBe(503);
  });
});
