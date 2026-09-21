import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { FixtureProofFeed, type ProofFeed } from "@/lib/schemas/site";

/**
 * Loading a proof feed out of a fixture, with live content refused.
 *
 * `ProofFeed` describes what may reach the renderer. This is the narrower thing:
 * what may sit in a file on disk. The difference is `gbp_live`, which parses in
 * production and cannot parse here, because a committed fixture has an
 * indefinite life and Business Profile Content is purged at 30 days. INV-21,
 * INV-22.
 *
 * Every caller that reads a fixture's `proof.json` goes through this. The
 * provider's generic `loadFixture` stays generic; the type discipline is here,
 * where the pipeline's contracts live.
 */
export function loadFixtureProof(fixtureDir: string): ProofFeed | undefined {
  const file = join(fixtureDir, "proof.json");
  if (!existsSync(file)) return undefined;
  return parseFixtureProof(readFileSync(file, "utf8"), file);
}

/** Parses one proof feed, naming the file when it fails. */
export function parseFixtureProof(raw: string, where: string): ProofFeed {
  const result = FixtureProofFeed.safeParse(JSON.parse(raw) as unknown);
  if (result.success) return result.data;
  const detail = result.error.issues
    .map((i) => `  ${i.path.join(".") || "(root)"}: ${i.message}`)
    .join("\n");
  throw new Error(`Proof feed ${where} is not loadable as a fixture.\n${detail}`);
}

/** Every `proof.json` under a fixture root, for the repository-wide gate. */
export function fixtureProofFiles(root: string): string[] {
  if (!existsSync(root)) return [];
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) walk(full);
      else if (entry === "proof.json") out.push(full);
    }
  };
  walk(root);
  return out.sort((a, b) => relative(root, a).localeCompare(relative(root, b)));
}
