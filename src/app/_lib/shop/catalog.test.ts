import { describe, expect, it } from "vitest";
import { facts } from "@/app/_lib/ops/testing";
import { galleryWorld } from "@/app/_lib/owner-gallery/testing";
import { memoryCatalogStore, variantPriceCents, type CatalogProduct } from "@/lib/providers/db/shop-catalog";
import { catalogView, pickablePhotos, saveProduct, type SaveDeps } from "./catalog";
import { applyCatalogOp, catalogPath } from "./catalog-dispatch";
import { catalogMessage, CATALOG_REFUSED, dollars } from "./catalog-copy";
import { parseDollars } from "./catalog-form";
import { hoodieDraft, hoodieForm } from "./testing";

const A = "alpha-apparel";
const B = "bravo-apparel";
const ACT = { by: "acct_owner", at: new Date("2026-11-10T12:00:00.000Z") };

function deps(over: Partial<SaveDeps> = {}) {
  const world = galleryWorld();
  const store = memoryCatalogStore();
  return { world, store, deps: { store, photos: world.tables, enabled: true, ...over } satisfies SaveDeps };
}

const cell = (p: CatalogProduct, size: string, color: string) => {
  const s = p.options.find((o) => o.kind === "size" && o.value === size)!;
  const c = p.options.find((o) => o.kind === "color" && o.value === color)!;
  return p.variants.find((v) => v.sizeOptionId === s.id && v.colorOptionId === c.id)!;
};

describe("the hoodie through the editor's form (issue #175 done criteria)", () => {
  it("an owner posts 4 sizes by 3 colors, XL at $42 over a $38 base, stock on two variants, and one photo", async () => {
    const { world, store, deps: d } = deps();
    const photo = world.photo(A, "product");
    const outcome = await applyCatalogOp(A, "save", hoodieForm({}, [photo]), "acct_owner", d);
    expect(outcome).toMatchObject({ ok: true, code: "created" });
    expect(catalogPath("/account/shop", outcome)).toBe(`/account/shop/product/${outcome.productId}?catalog=created`);
    const hoodie = (await store.product(A, outcome.productId!))!;
    expect(hoodie.variants).toHaveLength(12);
    expect(hoodie.basePriceCents).toBe(3800);
    expect(["Black", "Heather Gray", "Navy"].map((c) => variantPriceCents(hoodie, cell(hoodie, "XL", c)))).toEqual([4200, 4200, 4200]);
    expect(variantPriceCents(hoodie, cell(hoodie, "M", "Black"))).toBe(3800);
    expect(hoodie.variants.filter((v) => v.stockCount !== null).map((v) => v.stockCount)).toEqual([5, 0]);
    expect(hoodie.personalization).toEqual({ label: "Name to embroider", maxLength: 12 });
    expect(hoodie.photos).toEqual([{ mediaId: photo, position: 0 }]);
    expect(hoodie.updatedBy).toBe("acct_owner");
  });

  it("hide, mark sold out and move come back with their own lines", async () => {
    const { store, deps: d } = deps();
    const first = await applyCatalogOp(A, "save", hoodieForm(), "acct_owner", d);
    const second = await applyCatalogOp(A, "save", hoodieForm({ name: "Crew tee", sizes: "", colors: "", v_count: "0" }), "acct_owner", d);
    const id = (o: typeof first) => {
      const f = new FormData();
      f.set("id", o.productId!);
      return f;
    };
    expect(await applyCatalogOp(A, "hide", id(first), "acct_owner", d)).toMatchObject({ ok: true, code: "hidden" });
    expect(await applyCatalogOp(A, "sold_out", id(first), "acct_owner", d)).toMatchObject({ ok: true, code: "sold_out" });
    expect(await applyCatalogOp(A, "up", id(second), "acct_owner", d)).toMatchObject({ ok: true, code: "moved" });
    const catalog = await store.catalog(A);
    expect(catalog.products.map((p) => [p.name, p.hidden, p.soldOut])).toEqual([
      ["Crew tee", false, false],
      ["Club hoodie", true, true],
    ]);
    expect(catalogMessage("hidden")).toEqual({ tone: "ok", line: "Hidden. Buyers will not see it." });
  });

  it("a bad price or stock in the form refuses with its own line and writes nothing", async () => {
    const { store, deps: d } = deps();
    expect(await applyCatalogOp(A, "save", hoodieForm({ price: "thirty" }), "acct_owner", d)).toMatchObject({ ok: false, code: "price" });
    expect(await applyCatalogOp(A, "save", hoodieForm({ v0_stock: "-2" }), "acct_owner", d)).toMatchObject({ ok: false, code: "variant_stock" });
    expect(await applyCatalogOp(A, "save", hoodieForm({ v0_price: "4.999" }), "acct_owner", d)).toMatchObject({ ok: false, code: "variant_price" });
    expect(await applyCatalogOp(A, "save", hoodieForm({ p_max: "" }), "acct_owner", d)).toMatchObject({ ok: false, code: "personalization" });
    expect((await store.catalog(A)).products).toEqual([]);
    expect(catalogMessage("price")).toEqual({ tone: "error", line: CATALOG_REFUSED.price });
    expect(catalogMessage("<script>")).toBeUndefined();
  });

  it("parses dollars without guessing", () => {
    expect(parseDollars("38", "price")).toBe(3800);
    expect(parseDollars("$1,200.5", "price")).toBe(120050);
    expect(parseDollars(" ", "price")).toBeNull();
    expect(() => parseDollars("38.123", "price")).toThrow();
    expect(dollars(4200)).toBe("$42");
    expect(dollars(4250)).toBe("$42.50");
  });
});

describe("product photos reuse the owner photo pipeline (ADR-0019)", () => {
  it("takes only this tenant's approved owner photo under a live grant", async () => {
    const { world, store, deps: d } = deps();
    const mine = world.photo(A, "product");
    const theirs = world.photo(B, "product");
    const pending = world.photo(A, "product", { status: "pending" });
    const withdrawn = world.photo(A, "product");
    world.withdraw(withdrawn);
    const revoked = world.photo(A, "product");
    world.revoke(revoked);
    for (const bad of [theirs, pending, withdrawn, revoked]) {
      expect(await saveProduct(A, hoodieDraft({ photoMediaIds: [bad] }), ACT, d)).toEqual({ ok: false, reason: "photos" });
    }
    expect((await store.catalog(A)).products).toEqual([]);
    expect((await saveProduct(A, hoodieDraft({ photoMediaIds: [mine] }), ACT, d)).ok).toBe(true);
    expect((await pickablePhotos(A, world.tables)).map((p) => p.mediaId)).toEqual([mine]);
    expect((await pickablePhotos(B, world.tables)).map((p) => p.mediaId)).toEqual([theirs]);
  });
});

describe("copy rules: owner text is the owner's, model text passes the claims gate (ADR-0003)", () => {
  const record = { facts: facts({ displayName: "Alpha Apparel" }), packId: null };

  it("owner-typed text saves as typed, even wording the gate would refuse in generated copy", async () => {
    const { deps: d } = deps();
    const result = await saveProduct(A, hoodieDraft({ description: "The best hoodie in town, free hemming." }), ACT, d);
    expect(result.ok).toBe(true);
  });

  it("model-written text with an unsupported claim or a banned phrase is refused and nothing is written", async () => {
    const { store, deps: d } = deps({});
    const claim = await saveProduct(A, hoodieDraft({ copySource: "model", description: "Free shipping and a lifetime warranty." }), ACT, { ...d, record });
    expect(claim).toMatchObject({ ok: false, reason: "model_copy" });
    const tell = await saveProduct(A, hoodieDraft({ copySource: "model", description: "Unlock a state of the art hoodie." }), ACT, { ...d, record });
    expect(tell).toMatchObject({ ok: false, reason: "model_copy" });
    // No record to check against: refused, never waved through.
    expect(await saveProduct(A, hoodieDraft({ copySource: "model" }), ACT, d)).toMatchObject({ ok: false, reason: "model_copy" });
    expect((await store.catalog(A)).products).toEqual([]);
    const plain = await saveProduct(A, hoodieDraft({ copySource: "model", description: "Midweight cotton fleece with a front pocket." }), ACT, { ...d, record });
    expect(plain.ok).toBe(true);
  });
});

describe("SHOP_ENABLED and no store", () => {
  it("off: every act refuses and the view is hidden, before any read", async () => {
    const reads: string[] = [];
    const spy = new Proxy(memoryCatalogStore(), {
      get(target, prop, receiver) {
        reads.push(String(prop));
        return Reflect.get(target, prop, receiver);
      },
    });
    const world = galleryWorld();
    const d: SaveDeps = { store: spy, photos: world.tables, enabled: false };
    expect(await catalogView(A, d)).toEqual({ kind: "hidden" });
    expect(await saveProduct(A, hoodieDraft(), ACT, d)).toEqual({ ok: false, reason: "disabled" });
    for (const op of ["hide", "up", "remove", "category_save"] as const) {
      expect(await applyCatalogOp(A, op, new FormData(), "acct_owner", d)).toMatchObject({ ok: false, code: "disabled" });
    }
    expect(reads).toEqual([]);
  });

  it("no store wired (postgres before 0056 is applied): unavailable", async () => {
    const world = galleryWorld();
    const d: SaveDeps = { store: null, photos: world.tables, enabled: true };
    expect(await catalogView(A, d)).toEqual({ kind: "unavailable" });
    expect(await saveProduct(A, hoodieDraft(), ACT, d)).toEqual({ ok: false, reason: "unavailable" });
  });

  it("the committed default is off", async () => {
    const { shopEnabled } = await import("./flag");
    expect(shopEnabled({})).toBe(false);
    expect(shopEnabled({ SHOP_ENABLED: "1" })).toBe(false);
  });
});
