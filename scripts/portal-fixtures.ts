/**
 * Seeds the two TEST portal subscribers (issue #172) into the LOCAL files
 * stores, for walking /account under `next dev`. See the PR body or
 * `src/app/_lib/accounts/portal-fixtures.ts` for the walk-through.
 *
 *   DATA_BACKEND=files npx tsx --tsconfig scripts/tsconfig.screenshot.json --require ./scripts/asset-stub.cjs scripts/portal-fixtures.ts
 *   (or: DATA_BACKEND=files npm run portal:fixtures)
 *
 * Refuses unless DATA_BACKEND=files is set and no hosted database, Stripe or
 * Vercel variable is present. Writes only under the files stores (`data/`,
 * gitignored, or the NORTHLIGHT_*_DIR overrides). The business is the
 * invented Cobbanridge Roofing sample under two fixture slugs, with its
 * sample mark cleared so the local fake checkout accepts it; the site is the
 * recorded fixture replayed through the QA gate, so no model is called and
 * nothing leaves this machine. No session, link or cookie is printed: the
 * sign-in is the local-only route `/account/fixture-sign-in`.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

async function main(): Promise<void> {
  const { fixtureSignInAllowed, PORTAL_FIXTURES, LIVE_ENV_NAMES } = await import("@/app/_lib/accounts/portal-fixtures");
  // The script itself is not `next dev`; the rest of the gate is the same.
  if (!fixtureSignInAllowed({ ...process.env, NODE_ENV: "development" })) {
    throw new Error(`Refusing: set DATA_BACKEND=files and unset ${LIVE_ENV_NAMES.join(", ")}.`);
  }

  const { BusinessFacts } = await import("@/lib/schemas/site");
  const { parseFixtureProof } = await import("@/lib/pipeline/fixture-proof");
  const { setProviders } = await import("@/lib/providers");
  const { fakeModelProvider } = await import("@/lib/providers/models/fake");
  const { saveProspect, loadProspect, writeStoredSite } = await import("@/app/_lib/sites/store");
  const { buildCandidate } = await import("@/app/_lib/sites/candidate");
  const { emptySubscription, overwriteSubscription } = await import("@/app/_lib/billing/store");
  const { publishStore } = await import("@/app/_lib/publish/store");
  const { seedGalleryPhotoRecords } = await import("@/app/_lib/accounts/portal-fixtures");
  const { photoTablesFor, reviewTablesFor } = await import("@/app/_lib/photos/wiring");
  const { fakeOwnerBytesStore } = await import("@/lib/providers/storage/owner-memory");

  const fixtureDir = join(process.cwd(), "src/lib/pipeline/__fixtures__/cobbanridge-roofing");
  const baseFacts = { ...(JSON.parse(readFileSync(join(fixtureDir, "facts.json"), "utf8")) as object), sample: false };
  const proof = parseFixtureProof(readFileSync(join(fixtureDir, "proof.json"), "utf8"), join(fixtureDir, "proof.json"));
  setProviders({
    models: fakeModelProvider(fixtureDir),
    places: null as never,
    gbp: null as never,
    domains: null as never,
    email: null as never,
    outbound: null as never,
  });

  for (const f of Object.values(PORTAL_FIXTURES)) {
    // Each fixture business has its own tenant id, so no two share photo or pair records.
    const facts = BusinessFacts.parse({ ...baseFacts, tenantId: f.tenantId });
    await saveProspect({ slug: f.slug, facts, proof, vertical: "trades_replacement" });
    const record = await loadProspect(f.slug);
    if (!record) throw new Error(`the ${f.id} fixture did not save`);
    const built = await buildCandidate({ slug: f.slug, record, stockPort: null, channel: "fixture-replay", startedAt: new Date() });
    if (built.status !== "built") throw new Error(`the ${f.id} fixture did not pass QA`);
    await writeStoredSite(f.slug, built.site);
    // Claimed, not paid: the sign-in route buys the TEST plan through the local fake.
    await overwriteSubscription({ ...emptySubscription(f.slug), state: "claimed", ownerEmail: f.email, accountId: f.accountId, claimedAt: new Date().toISOString() });

    const publish = publishStore();
    if (f.id === "clear" || f.id === "gallery") {
      const at = new Date();
      await publish.setState(f.slug, { status: "live", publishedAt: at.toISOString() });
      await publish.logEvent(f.slug, { action: "publish", result: "live", actor: `owner:${f.accountId}`, siteRef: f.slug, rules: [], at });
    } else {
      await publish.setState(f.slug, { status: "preview" });
    }
    if (f.id === "gallery") {
      // Six approved TEST job photos (synthetic stripes). The bytes store here only measures the masters; the
      // sign-in route puts the same bytes into the dev process's own in-memory store.
      await seedGalleryPhotoRecords(f, facts.displayName, { tables: photoTablesFor(), review: reviewTablesFor(), bytes: fakeOwnerBytesStore() });
    }
    console.log(`seeded the ${f.id} TEST subscriber`);
  }
  console.log("Next: start next dev with DATA_BACKEND=files and a local PREVIEW_SHARE_SECRET, then open /account/fixture-sign-in?as=pending, ?as=clear or ?as=gallery (the gallery one also needs NORTHLIGHT_OWNER_BYTES=memory).");
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
