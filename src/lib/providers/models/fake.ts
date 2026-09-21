import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { ModelProvider } from "../types";

/**
 * Replays a recorded fixture instead of calling a model.
 *
 * This exists so `npm test` passes with no API keys present and so prompt work
 * can be reviewed as a diff of generated output. See .claude/skills/pipeline-fixture.
 *
 * Pages are returned in the order the plan lists them, matched by path, not in
 * filename order. Filename order silently reorders the site's navigation and is
 * the kind of fixture artifact that looks like a real bug for an hour.
 */
export function fakeModelProvider(fixtureDir: string): ModelProvider {
  const plan = JSON.parse(readFileSync(join(fixtureDir, "plan.json"), "utf8")) as {
    pages: Array<{ path: string }>;
  };

  const byPath = new Map<string, unknown>();
  for (const file of readdirSync(join(fixtureDir, "pages"))) {
    if (!file.endsWith(".json") || file.includes("hallucinated")) continue;
    const raw = JSON.parse(readFileSync(join(fixtureDir, "pages", file), "utf8")) as { path?: string };
    if (raw.path) byPath.set(raw.path, raw);
  }

  let cursor = 0;

  return {
    async structured({ stage, parse }) {
      const started = Date.now();

      if (stage === "plan") {
        // Every generation opens with its plan, so a plan call marks a new
        // run: reset the page cursor. Without this, one provider instance
        // registered for a process's lifetime (generate-on-request's
        // bootstrap) crashed on the second site it ever generated, found by
        // the 2026-09-21-d verification.
        cursor = 0;
        return { value: parse(plan), costUsd: 0, ms: Date.now() - started };
      }

      const spec = plan.pages[cursor];
      if (!spec) throw new Error(`Fixture ${fixtureDir}: plan has no page at index ${cursor}`);
      cursor += 1;

      const raw = byPath.get(spec.path);
      if (!raw) throw new Error(`Fixture ${fixtureDir}: no recorded page for path ${spec.path}`);
      return { value: parse(raw), costUsd: 0, ms: Date.now() - started };
    },
  };
}

/** Loads a single recorded artifact by name, for tests that need one in isolation. */
export function loadFixture(fixtureDir: string, relPath: string): unknown {
  return JSON.parse(readFileSync(join(fixtureDir, relPath), "utf8")) as unknown;
}
