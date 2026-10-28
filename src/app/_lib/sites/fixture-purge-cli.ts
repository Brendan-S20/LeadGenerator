import {
  FIXTURE_PURGE_ALLOWLIST,
  FIXTURE_PURGE_KEEP,
  FIXTURE_PURGE_SLUGS_MAX,
  fixtureSlugRefusal,
} from "@/lib/providers/db/fixture-purge";
import type { FixturePurgeArgs, FixturePurgeOutcome, FixturePurgeRow } from "@/lib/providers/db/types";

/**
 * The #96 allowlisted fixture purge, the operator's command, the logic.
 * Migration 0038. Wrapper: `scripts/purge-fixtures.ts`.
 *
 *   npx tsx --env-file=.env.local scripts/purge-fixtures.ts [--slug S ...]             dry run
 *   npx tsx --env-file=.env.local scripts/purge-fixtures.ts --execute [--slug S ...]   deletes
 *
 * Without `--slug`, the whole allowlist. A kept slug (vandenberg-roofing,
 * brendan-test-roofing) or one not on the allowlist is refused here with
 * usage, before anything is sent; the database refuses it again whatever
 * this says. This is the one deleting purge path production allows (the prod
 * guard in `./prod-guard.ts`); the first line names the target and the mode
 * before anything runs. Prints slugs, outcomes and labels only.
 *
 * Exit codes: 0 done; 1 any slug failed; 2 usage or a refused slug; 3 could
 * not run.
 */

export interface FixturePurgeIo {
  out: (line: string) => void;
  err: (line: string) => void;
}

export interface FixturePurgeCliDeps {
  run: (args: FixturePurgeArgs) => Promise<readonly FixturePurgeRow[]>;
  production: () => boolean;
}

const USAGE =
  `usage: purge-fixtures [--execute] [--slug S]...   (dry run without --execute; up to ${FIXTURE_PURGE_SLUGS_MAX} --slug, ` +
  `default the whole #96 allowlist: ${FIXTURE_PURGE_ALLOWLIST.join(", ")})`;

export async function runFixturePurgeCli(argv: readonly string[], io: FixturePurgeIo, deps: FixturePurgeCliDeps): Promise<number> {
  let execute = false;
  const slugs: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--execute") {
      execute = true;
    } else if (arg === "--slug") {
      const value = argv[i + 1];
      i += 1;
      if (value === undefined || value.startsWith("--")) {
        io.err(USAGE);
        return 2;
      }
      slugs.push(value);
    } else {
      io.err(USAGE);
      return 2;
    }
  }
  if (slugs.length > FIXTURE_PURGE_SLUGS_MAX) {
    io.err(USAGE);
    return 2;
  }
  for (const slug of slugs) {
    const refusal = fixtureSlugRefusal(slug);
    if (refusal === "keep") {
      io.err(`refused: ${slug} is kept forever (${FIXTURE_PURGE_KEEP.join(", ")}); nothing was sent`);
      return 2;
    }
    if (refusal === "not_allowlisted") {
      io.err(`refused: ${slug} is not on the #96 allowlist; nothing was sent`);
      return 2;
    }
  }

  let production: boolean;
  try {
    production = deps.production();
  } catch (error) {
    io.err(`could not run: ${error instanceof Error ? error.name : "UnknownError"}`);
    return 3;
  }
  const target = production ? "production database" : "non-production database";
  io.out(
    execute
      ? `EXECUTE on the ${target}: purging allowlisted #96 fixture tenants`
      : `dry run on the ${target}: nothing is deleted (pass --execute to purge)`,
  );

  let rows: readonly FixturePurgeRow[];
  try {
    rows = await deps.run({ execute, ...(slugs.length > 0 ? { slugs } : {}) });
  } catch (error) {
    io.err(`could not run: ${error instanceof Error ? error.name : "UnknownError"}`);
    return 3;
  }
  const counts: Record<FixturePurgeOutcome, number> = { would_purge: 0, purged: 0, skipped: 0, refused: 0, absent: 0, failed: 0 };
  for (const row of rows) {
    counts[row.outcome] += 1;
    const reasons = row.reasons.length > 0 ? `  ${row.reasons.join(",")}` : "";
    io.out(`${row.outcome.padEnd(11)} ${row.slug}${reasons}`);
  }
  io.out(
    `${execute ? "execute" : "dry_run"}: ` +
      (Object.keys(counts) as FixturePurgeOutcome[]).map((k) => `${k} ${counts[k]}`).join(", "),
  );
  return counts.failed > 0 ? 1 : 0;
}
