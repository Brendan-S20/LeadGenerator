import { writeFileSync } from "node:fs";
import { expect, it } from "vitest";
import { resolvePublishedTenant } from "@/lib/domains/published";
import { resolveCustomDomain } from "@/lib/domains/resolve";
import { createDbClient } from "@/lib/providers/db/client";

/**
 * The adapter canary for `src/lib/env/adapter-guard.test.ts`. When
 * GUARD_ADAPTER_CANARY_MARKER names a path, it drives every in-process path
 * that reaches the database from process.env (the db client, and the
 * middleware's two direct RPC lookups) through the real fetch, and records
 * how each answered. The guard test runs it under a throwaway config with no
 * global setup and a fabricated hosted SUPABASE_URL: each must refuse before
 * any request leaves. In a normal run it is a no-op pass.
 */
const REFUSAL = "Refusing to run tests";

async function refused(run: () => Promise<unknown>): Promise<boolean> {
  try {
    await run();
    return false;
  } catch (error) {
    return String((error as Error)?.message ?? "").includes(REFUSAL);
  }
}

it("guard adapter canary", async () => {
  const marker = process.env.GUARD_ADAPTER_CANARY_MARKER;
  if (!marker) return expect(true).toBe(true);
  const { error } = await createDbClient({ maxAttempts: 1, timeoutMs: 2000 }).from("tenants").select("id").limit(1);
  const results = {
    db: String(error?.message ?? "").includes(REFUSAL),
    customDomain: await refused(() => resolveCustomDomain("example-roofing.com")),
    published: await refused(() => resolvePublishedTenant("example-roofing")),
  };
  writeFileSync(marker, `${JSON.stringify(results)}\n`);
  expect(results).toEqual({ db: true, customDomain: true, published: true });
});
