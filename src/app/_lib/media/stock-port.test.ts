import { describe, expect, it } from "vitest";
import { fakeDb } from "@/lib/providers/db";
import { ensureTenant } from "@/app/_lib/testing/store-backend";
import { defaultStockPort, stockLibraryPort, type StockPortLogger } from "./stock-port";
import { stockTablesFrom } from "./stock-tables";
import { approvedLibraryPhoto, libraryRowFor } from "./testing";

const ID = "5b0a7c1e-2d3f-4a5b-8c6d-7e8f9a0b1c2d";
const ENV = { NODE_ENV: "production" };

describe("stockLibraryPort, DRESS's view of the library", () => {
  it("lists approved rows for the pack and kind, and places through placeStockPhoto into the tenant's rows", async () => {
    const db = fakeDb();
    await ensureTenant("alpha-roofing", db);
    const tables = stockTablesFrom(db);
    await approvedLibraryPhoto(tables, ID);
    await tables.stockPhotos.insertPending(libraryRowFor("0a0a7c1e-2d3f-4a5b-8c6d-7e8f9a0b1c2d"));
    const port = stockLibraryPort(tables, { env: ENV });

    const listed = (await port.listApproved("trades_replacement", "atmosphere")) as { id: string }[];
    expect(listed.map((r) => r.id)).toEqual([ID]);
    expect(await port.listApproved("medical_dental", "atmosphere")).toEqual([]);

    const { media } = (await port.place("alpha-roofing", ID)) as { media: { slug: string; stockPhotoId: string } };
    expect(media).toMatchObject({ slug: "alpha-roofing", stockPhotoId: ID });
    // A pending photo is refused by the store, which DRESS turns into a skip.
    await expect(port.place("alpha-roofing", "0a0a7c1e-2d3f-4a5b-8c6d-7e8f9a0b1c2d")).rejects.toThrow(/approved/);
  });

  it("a library that cannot be read is an empty library, logged by class and kind only", async () => {
    const logs: Parameters<StockPortLogger>[0][] = [];
    const tables = stockTablesFrom(fakeDb());
    const port = stockLibraryPort(
      {
        ...tables,
        stockPhotos: {
          ...tables.stockPhotos,
          listApproved: () => Promise.reject(Object.assign(new Error('relation "public.stock_photos" does not exist select * from x'), { name: "DbError", kind: "upstream" })),
        },
      },
      { log: (r) => logs.push(r) },
    );
    expect(await port.listApproved("trades_replacement", "atmosphere")).toEqual([]);
    expect(logs).toEqual([{ event: "stock.port.list_failed", error: "DbError:upstream" }]);
  });

  it("files mode has no library: no port at all", () => {
    expect(defaultStockPort("files")).toBeNull();
  });
});
