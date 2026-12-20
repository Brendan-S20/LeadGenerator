import { describe, expect, it } from "vitest";
import { requireScratchOrAnnounceSkip, useScratchStack } from "../../app/_lib/testing/scratch-postgres";
import { join } from "node:path";
import { parsePresent, READ_QUERY } from "./read";
import { listMigrationFiles, readMigration } from "./static";
import { statusOf } from "./status";

// Proves the static reading against a real database: the harness applies every
// migration in order, so every file that creates something must read "applied".
const config = requireScratchOrAnnounceSkip("migrations/status.pg.test.ts");

describe.skipIf(!config)("migration status against scratch Postgres", () => {
  const stack = useScratchStack(config);

  it("reads every file with objects as applied", async () => {
    const rows = await stack().sql<{ kind: string; name: string }>(READ_QUERY);
    const present = parsePresent(rows.map((r) => `${r.kind}|${r.name}`).join("\n"));
    const files = listMigrationFiles(join(process.cwd(), "supabase/migrations")).map(readMigration);
    const notApplied = statusOf(files, present).filter((s) => s.state !== "applied" && s.state !== "no_objects");
    expect(notApplied.map((s) => `${s.name} ${s.state} ${s.found}/${s.total}`)).toEqual([]);
  });

  it("reads a table dropped from the database as partial or missing", async () => {
    await stack().sqlAs("postgres", "drop table if exists public.owner_notice_outbox cascade");
    const rows = await stack().sql<{ kind: string; name: string }>(READ_QUERY);
    const present = parsePresent(rows.map((r) => `${r.kind}|${r.name}`).join("\n"));
    const files = listMigrationFiles(join(process.cwd(), "supabase/migrations")).map(readMigration);
    expect(statusOf(files, present).find((s) => s.name.startsWith("0086_"))?.state).toBe("missing");
  });
});
