import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { ClaimsContract } from "@/lib/schemas/site";

/**
 * The claims contract a recorded fixture's copy was written under (ADR-0026):
 * its `handoff.json` `claimsContract`; absent, or no `handoff.json` (as
 * vandenberg has none), is 1. A value that is not a contract throws: a replay
 * must never guess which rule its copy obeyed.
 *
 * Its own module, with nothing but fs and the schema, so the samples build
 * and the fixture scripts can read it without the model bootstrap
 * (`./provider-bootstrap.ts`, which re-exports it and uses it for the replay
 * channel).
 */

const HandoffContract = z.object({ claimsContract: ClaimsContract.optional() }).passthrough();

export function fixtureClaimsContract(fixtureDir: string): ClaimsContract {
  const file = join(fixtureDir, "handoff.json");
  if (!existsSync(file)) return 1;
  const parsed = HandoffContract.safeParse(JSON.parse(readFileSync(file, "utf8")) as unknown);
  if (!parsed.success) throw new Error(`The claimsContract in ${file} is not 1 or 2.`);
  return parsed.data.claimsContract ?? 1;
}
