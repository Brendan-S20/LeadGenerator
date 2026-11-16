import { writeFileSync } from "node:fs";
import { expect, it } from "vitest";
import { createDbClient } from "@/lib/providers/db/client";

/**
 * The adapter canary for `src/lib/env/prod-guard.test.ts`. When
 * GUARD_ADAPTER_CANARY_MARKER names a path, it builds the real db client from
 * process.env, sends one query through the platform fetch, and records how
 * the adapter answered. The guard test runs it under a throwaway config with
 * no global setup and a fabricated hosted SUPABASE_URL: the adapter must
 * refuse before any request leaves. In a normal run it is a no-op pass.
 */
it("guard adapter canary", async () => {
  const marker = process.env.GUARD_ADAPTER_CANARY_MARKER;
  if (!marker) return expect(true).toBe(true);
  const { error } = await createDbClient({ maxAttempts: 1, timeoutMs: 2000 }).from("tenants").select("id").limit(1);
  const refused = String(error?.message ?? "").includes("Refusing to run tests");
  writeFileSync(marker, refused ? "refused\n" : "not refused\n");
  expect(refused).toBe(true);
});
