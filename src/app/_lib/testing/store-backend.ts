import { afterEach, beforeEach } from "vitest";
import { fakeDb, NORTH_ORG_NAME, type Db, type FakeDb } from "@/lib/providers/db";
import { selectDataBackend, setStoreDbForTests, storeDb, type DataBackend } from "@/app/_lib/data-backend";

/**
 * Test support for suites that run under either backend (ADR-0017). Not a test
 * file. The backend is whatever `DATA_BACKEND` says for the run: `npm test`
 * runs files, `DATA_BACKEND=postgres npx vitest run` runs the same suites
 * against a fresh in-memory `fakeDb()` per test. A suite that is about one
 * backend only pins it itself with `vi.hoisted`, before any store loads.
 *
 * The fake enforces no CHECK, trigger or foreign key (ADR-0017, test posture),
 * so a green run here proves the stores' logic, not the schema. The schema is
 * the `*.pg.test.ts` suites' job, against a scratch Postgres.
 */

export const TEST_BACKEND: DataBackend = selectDataBackend();

/**
 * Registers the per-test hooks. In postgres mode each test gets its own empty
 * fake (with The North's organization, as 0001 seeds it); in files mode this
 * does nothing, and each suite keeps pointing its roots at a temp directory.
 */
export function useStoreBackend(): { fake: () => FakeDb } {
  let current: FakeDb | null = null;
  beforeEach(() => {
    if (TEST_BACKEND !== "postgres") return;
    current = fakeDb();
    setStoreDbForTests(current);
  });
  afterEach(() => {
    if (TEST_BACKEND !== "postgres") return;
    setStoreDbForTests(null);
    current = null;
  });
  return {
    fake: () => {
      if (!current) throw new Error("no fake Db: this run is files mode, or the hook has not run");
      return current;
    },
  };
}

/**
 * In postgres mode, makes sure a tenants row exists for the slug (no preview
 * facts: a slug, not a prospect record), because sites, sessions and
 * subscriptions all hang off one (0003 and 0004 foreign keys). The files
 * backend has no such rule, so this does nothing there.
 */
export async function ensureTenant(slug: string, db: Db | null = null): Promise<void> {
  if (TEST_BACKEND !== "postgres" && db === null) return;
  const target = db ?? storeDb();
  if (await target.tenants.getBySlug(slug)) return;
  const orgId = await target.organizations.getIdByName(NORTH_ORG_NAME);
  if (!orgId) throw new Error(`no "${NORTH_ORG_NAME}" organization in this database`);
  await target.tenants.insert({ orgId, slug });
}
