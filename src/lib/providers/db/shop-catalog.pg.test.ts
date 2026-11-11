import { describe, expect, it } from "vitest";
import { requireScratchOrAnnounceSkip, useScratchStack, type ScratchStack } from "@/app/_lib/testing/scratch-postgres";
import { hoodieDraft } from "@/app/_lib/shop/testing";
import { silentDbLogger } from "./index";
import { postgresCatalogStore } from "./shop-catalog-postgres";
import { defineCatalogIsolationSuite } from "./shop-catalog.isolation";

// Migration 0056 (issue #175) and the Postgres adapter, on a scratch cluster
// over PostgREST: the hoodie round trip and the store-level isolation suite.
// Skips loudly without a cluster. The SQL-level proof (RLS on every table,
// the composite keys, the photo guard, the DOWN block) is
// scripts/shop-catalog-scratch-proof.sh, which needs only psql. The session
// that wrote this ran that script; it had no PostgREST binary, so this suite
// skipped there.

const config = requireScratchOrAnnounceSkip("providers/db/shop-catalog.pg.test.ts");

const q = (v: string) => `'${v.replace(/'/g, "''")}'`;

async function tenant(s: ScratchStack, slug: string): Promise<string> {
  await s.sqlAs("postgres", `insert into organizations (name) values (${q(`Org ${slug}`)});`);
  await s.sqlAs("postgres", `insert into tenants (org_id, slug) select id, ${q(slug)} from organizations where name = ${q(`Org ${slug}`)};`);
  const [row] = await s.sql<{ id: string }>(`select id from tenants where slug = ${q(slug)}`);
  return row!.id;
}

/** A seed photo row in the scratch cluster only: triggers off, as in the psql proof. */
async function photo(s: ScratchStack, tenantId: string, id: string): Promise<string> {
  await s.sqlAs(
    "postgres",
    `set session_replication_role = replica;
     insert into media (id, tenant_id, storage_path, alt_text, license, exif_stripped, slot, width, height, bytes, content_sha256,
                        photo_request_id, consent_grant_id, review_status, reviewed_at, reviewed_by)
       values (${q(id)}, ${q(tenantId)}, 'owner-photos/' || ${q(tenantId)} || '/' || ${q(id)} || '/master.jpg', 'Product photo', 'owner_upload', true, 'product',
               1200, 1200, 1000, encode(sha256(${q(id)}::bytea), 'hex'), gen_random_uuid(), gen_random_uuid(), 'approved', now(), 'scratch');
     reset session_replication_role;`,
  );
  return id;
}

describe.skipIf(!config)("scratch Postgres: shop catalog (0056)", () => {
  const stack = useScratchStack(config);
  const store = () => postgresCatalogStore({ env: stack().restEnv, logger: silentDbLogger, maxAttempts: 1 });
  let n = 0;

  it("the hoodie round trips: 12 variants, XL at 4200, stock on two", async () => {
    const s = stack();
    const t = await tenant(s, "hoodie-apparel");
    const media = await photo(s, t, "aaaaaaaa-0000-4000-8000-0000000000f1");
    const saved = await store().saveProduct("hoodie-apparel", hoodieDraft({ photoMediaIds: [media] }), { by: "owner", at: new Date() });
    expect(saved.variants).toHaveLength(12);
    expect(saved.variants.filter((v) => v.priceCents === 4200)).toHaveLength(3);
    expect(saved.variants.filter((v) => v.stockCount !== null).map((v) => v.stockCount).sort()).toEqual([0, 5]);
    expect(saved.photos).toEqual([{ mediaId: media, position: 0 }]);
    const again = await store().saveProduct("hoodie-apparel", hoodieDraft({ id: saved.id, photoMediaIds: [media] }), { by: "owner", at: new Date() });
    expect(again.variants.map((v) => v.id).sort()).toEqual(saved.variants.map((v) => v.id).sort());
  });

  defineCatalogIsolationSuite("postgres adapter, scratch", async () => {
    const s = stack();
    n++;
    const a = `alpha-shop-${n}`;
    const b = `bravo-shop-${n}`;
    const ta = await tenant(s, a);
    const tb = await tenant(s, b);
    return {
      store: store(),
      a,
      b,
      photoA: await photo(s, ta, `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, "0")}`),
      photoB: await photo(s, tb, `bbbbbbbb-0000-4000-8000-${String(n).padStart(12, "0")}`),
    };
  });
});
