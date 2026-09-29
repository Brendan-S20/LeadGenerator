import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { filesAttestationStore, guardedAttestationStore, type AttestationStore } from "./attestations";
import { runFactCorrectionsCli } from "./attestations-cli";

/**
 * The operator's fact-corrections command (L10-kk2): a report is resolved
 * only with a named operator and one of two closed outcomes, once, for its own
 * tenant; nothing else the operator types is stored.
 */

const A = "alpha-roofing";
const B = "beta-plumbing";
let dir: string;
let store: AttestationStore;
let out: string[];
let err: string[];
const io = { out: (l: string) => out.push(l), err: (l: string) => err.push(l) };
const now = () => new Date("2026-09-29T18:00:00.000Z");

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "nl-factcli-"));
  store = guardedAttestationStore(filesAttestationStore(dir));
  out = [];
  err = [];
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function open(slug = A): Promise<string> {
  const row = await store.corrections.insert(slug, {
    factsVersion: "a".repeat(64),
    fields: ["phone"],
    note: "Old number.\nNew one is 555-0199.",
    reportedBy: "acct_a",
    reportedAt: "2026-09-29T12:00:00.000Z",
  });
  return row.id;
}

describe("fact-corrections", () => {
  it("lists a tenant's reports with the facts and the note", async () => {
    const id = await open();
    expect(await runFactCorrectionsCli(["list", A], io, { store })).toBe(0);
    expect(out.join("\n")).toContain(`${id}  reported 2026-09-29T12:00:00.000Z  OPEN, checkout held`);
    expect(out.join("\n")).toContain("facts: phone");
    expect(out.join("\n")).toContain("note: Old number. / New one is 555-0199.");
  });

  it("resolves once with the operator's name and the outcome, then refuses a second time", async () => {
    const id = await open();
    const argv = ["resolve", A, id, "--outcome", "no_change_needed", "--operator", "Brendan North"];
    expect(await runFactCorrectionsCli(argv, io, { store, now })).toBe(0);
    const [row] = await store.corrections.listBySlug(A);
    expect(row).toMatchObject({ resolution: "no_change_needed", resolvedBy: "Brendan North", resolvedAt: "2026-09-29T18:00:00.000Z" });
    expect(await runFactCorrectionsCli(argv, io, { store, now })).toBe(1);
    expect(err.join("\n")).toContain("already resolved");
  });

  it("refuses another tenant's report under this slug and changes nothing", async () => {
    const id = await open(B);
    expect(await runFactCorrectionsCli(["resolve", A, id, "--outcome", "facts_updated", "--operator", "Brendan"], io, { store, now })).toBe(1);
    const [row] = await store.corrections.listBySlug(B);
    expect(row!.resolvedAt).toBeNull();
  });

  it("refuses usage it cannot read: no operator, a blank one, an outcome off the list, an unknown flag", async () => {
    const id = await open();
    const bad = [
      [],
      ["resolve", A, id, "--outcome", "facts_updated"],
      ["resolve", A, id, "--outcome", "facts_updated", "--operator", "  "],
      ["resolve", A, id, "--outcome", "fixed", "--operator", "Brendan"],
      ["resolve", A, id, "--outcome", "facts_updated", "--operator", "Brendan", "--note", "x"],
      ["delete", A, id],
      ["list", A, "extra"],
    ];
    for (const argv of bad) expect(await runFactCorrectionsCli(argv, io, { store, now }), argv.join(" ")).toBe(2);
    expect((await store.corrections.listBySlug(A))[0]!.resolvedAt).toBeNull();
  });

  it("KK6-N1: list cuts a credential-bearing link in the note to its origin", async () => {
    await store.corrections.insert(A, {
      factsVersion: "a".repeat(64),
      fields: [],
      note: "See https://app.example/u/secret-token?x=1 for the right number.",
      reportedBy: "acct_a",
      reportedAt: "2026-09-29T12:00:00.000Z",
    });
    expect(await runFactCorrectionsCli(["list", A], io, { store })).toBe(0);
    const printed = out.join("\n");
    expect(printed).not.toContain("secret-token");
    expect(printed).toContain("https://app.example/u/[redacted");
  });

  it("cannot run without a store (postgres before the provider tables)", async () => {
    expect(await runFactCorrectionsCli(["list", A], io, { store: null })).toBe(3);
    expect(err.join("\n")).toContain("Nothing was changed");
  });
});
