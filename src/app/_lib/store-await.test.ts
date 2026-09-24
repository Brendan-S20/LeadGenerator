import { describe, expect, it } from "vitest";
import { analyzeProgram, projectProgram, virtualProgram, type Finding } from "./testing/misused-promises";

/**
 * The no-misused-promises guard ADR-0017 decision 1 requires over every store
 * call site. The store APIs return Promises in both backends since the swap;
 * an unawaited `readSession(id)` is a Promise, a Promise is truthy, and that
 * reads every visitor as signed in. See `./testing/misused-promises.ts` for
 * the two rules and what counts as consuming a Promise.
 *
 * The first block proves the guard can fail (planted violations, each one a
 * shape the swap could have left behind). The second runs it over the whole
 * repository, tests and scripts included, and expects nothing.
 */

const SURFACE = "/src/app/";

function plant(caller: string): Finding[] {
  const program = virtualProgram({
    "/virtual/src/app/_lib/accounts/session.ts": `
      export interface AccountSession { id: string; slug: string }
      export async function readSession(id: string): Promise<AccountSession | null> { return id ? { id, slug: "a" } : null; }
      export async function saveThing(): Promise<void> {}
    `,
    "/virtual/src/app/control/page.ts": `
      import { readSession, saveThing } from "../_lib/accounts/session";
      declare function expect(value: unknown): { toBeNull(): void; resolves: { toBeNull(): Promise<void> } };
      export async function caller(): Promise<unknown> {
        ${caller}
        return null;
      }
    `,
  });
  return analyzeProgram(program, { surfacePrefix: SURFACE, include: (f) => f.includes("/control/") });
}

describe("the misused-promises guard catches what the swap could leave behind", () => {
  it("flags a store Promise tested as a boolean", () => {
    const findings = plant(`if (readSession("x")) return "signed in";`);
    expect(findings.map((f) => f.rule)).toContain("conditional");
  });

  it("flags negation, ternaries and logical operands", () => {
    expect(plant(`if (!readSession("x")) return 1;`).some((f) => f.rule === "conditional")).toBe(true);
    expect(plant(`const v = readSession("x") ? 1 : 2; void v;`).some((f) => f.rule === "conditional")).toBe(true);
    expect(plant(`const v = readSession("x") && 1; void v;`).some((f) => f.rule === "conditional")).toBe(true);
  });

  it("flags a store call left floating as a statement", () => {
    expect(plant(`saveThing();`).map((f) => f.rule)).toEqual(["floating"]);
  });

  it("flags a store Promise handed to an ordinary assertion", () => {
    expect(plant(`expect(readSession("x")).toBeNull();`).map((f) => f.rule)).toEqual(["floating"]);
  });

  it("accepts the consuming shapes", () => {
    expect(plant(`if (await readSession("x")) return 1;`)).toEqual([]);
    expect(plant(`await saveThing();`)).toEqual([]);
    expect(plant(`await Promise.all([saveThing(), readSession("y")]);`)).toEqual([]);
    expect(plant(`await expect(readSession("x")).resolves.toBeNull();`)).toEqual([]);
    expect(plant(`void saveThing();`)).toEqual([]);
    expect(plant(`const p = readSession("x"); await p;`)).toEqual([]);
  });
});

describe("the repository has no misused store Promise", () => {
  it("finds nothing across src and scripts", () => {
    const findings = analyzeProgram(projectProgram(process.cwd()), {
      surfacePrefix: SURFACE,
      include: (f) => f.includes("/src/") || f.includes("/scripts/"),
    });
    const lines = findings.map((f) => `${f.rule} ${f.file.replace(process.cwd() + "/", "")}:${f.line} ${f.text}`);
    expect(lines).toEqual([]);
  }, 180_000);
});
