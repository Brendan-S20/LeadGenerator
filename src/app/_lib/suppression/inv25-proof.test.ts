import { rmSync } from "node:fs";
import { join } from "node:path";
import { fakeDb } from "@/lib/providers/db";
import { setStoreDbForTests } from "@/app/_lib/data-backend";
import { TEST_BACKEND } from "@/app/_lib/testing/store-backend";
import { defineInv25ProofSuite } from "./inv25-proof.suite";
import { seedSuppressionFloor } from "./testing";

/**
 * INV-25's proof, against whatever DATA_BACKEND the run carries: the files
 * backend under `npm test`, the in-memory fake under
 * `DATA_BACKEND=postgres npx vitest run`. The same suite runs against a real
 * scratch Postgres in `inv25-proof.pg.test.ts`. The suite itself, and why each
 * case is there, is in `inv25-proof.suite.ts`.
 */

defineInv25ProofSuite(
  TEST_BACKEND,
  TEST_BACKEND === "postgres"
    ? {
        // At the count floor (ruling 2026-09-24), as the live table is, so the
        // proof exercises the address check rather than the floor refusal.
        install: async () => {
          const db = fakeDb();
          await seedSuppressionFloor(db);
          setStoreDbForTests(db);
        },
        uninstall: () => setStoreDbForTests(null),
        // The db interface has no tenant delete (ADR-0017: the one delete is
        // the session sweep), so the fake cannot remove a prospect. The
        // scratch-Postgres run deletes the row with SQL and proves this case.
        deleteProspect: null,
      }
    : {
        install: () => {},
        uninstall: () => {},
        deleteProspect: async (slug, roots) => {
          rmSync(join(roots.prospectsRoot, slug), { recursive: true, force: true });
        },
      },
);
