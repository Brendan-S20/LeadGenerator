import { afterAll, beforeAll, describe, vi } from "vitest";
import { setStoreDbForTests } from "@/app/_lib/data-backend";
import { requireScratchOrAnnounceSkip, startScratchStack, type ScratchStack } from "@/app/_lib/testing/scratch-postgres";
import { defineInv25ProofSuite } from "./inv25-proof.suite";
import { seedSuppressionFloor } from "./testing";

// INV-25's proof rerun against a real scratch Postgres (0001 to 0010 applied),
// through the real adapter: the unsubscribe endpoint writes
// outbound_suppressions, the send path reads it, and deleting the prospect is
// a real `delete from tenants`. Skips loudly without a cluster.
const pinnedBackend = vi.hoisted(() => {
  const previous = process.env.DATA_BACKEND;
  process.env.DATA_BACKEND = "postgres";
  return previous;
});

const config = requireScratchOrAnnounceSkip("suppression/inv25-proof.pg.test.ts");
let stack: ScratchStack | null = null;

afterAll(async () => {
  setStoreDbForTests(null);
  await stack?.stop();
  if (pinnedBackend === undefined) delete process.env.DATA_BACKEND;
  else process.env.DATA_BACKEND = pinnedBackend;
});

describe.skipIf(!config)("scratch Postgres", () => {
  // The first test used to start the cluster inside its own beforeEach, which
  // vitest holds to the 10 s default hook limit. Building the database and
  // applying every migration takes about 11 s on a loaded machine, so the
  // first three tests timed out. Start it here instead, with a limit sized
  // for that. Scoped to this suite: no global timeout changes.
  beforeAll(async () => {
    stack ??= await startScratchStack(config!);
  }, 60_000);

  defineInv25ProofSuite("scratch postgres", {
    install: async () => {
      stack ??= await startScratchStack(config!);
      await stack.reset();
      // At the count floor, as the live table is (ruling 2026-09-24).
      await seedSuppressionFloor(stack.db);
      setStoreDbForTests(stack.db);
    },
    uninstall: () => setStoreDbForTests(null),
    deleteProspect: async (slug) => {
      await stack!.sqlAs("postgres", `delete from tenants where slug = '${slug.replace(/'/g, "''")}';`);
    },
  });
});
