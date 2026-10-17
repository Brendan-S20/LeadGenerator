import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { START_FORM_LIVE, startFormServes } from "./flag";
import { INTAKE_POSTGRES_WIRED } from "./store";

/** The /start gate (ADR-0031). Gate tests: not skipped. */

const base = { live: false, backend: "postgres" as const, postgresWired: false, privacyLive: true };

describe("startFormServes", () => {
  it("serves in files mode whatever the flag says (local dev and screenshots)", () => {
    expect(startFormServes({ ...base, backend: "files" })).toBe(true);
    expect(startFormServes({ ...base, backend: "files", live: true })).toBe(true);
  });

  it("does not serve in postgres mode while the flag is off", () => {
    expect(startFormServes(base)).toBe(false);
    expect(startFormServes({ ...base, postgresWired: true })).toBe(false);
  });

  it("does not serve in postgres mode with the flag on but no store", () => {
    expect(startFormServes({ ...base, live: true })).toBe(false);
  });

  it("serves in postgres mode only with the flag on and the store wired", () => {
    expect(startFormServes({ ...base, live: true, postgresWired: true })).toBe(true);
  });

  it("never serves without a live privacy page, in either mode", () => {
    expect(startFormServes({ ...base, backend: "files", privacyLive: false })).toBe(false);
    expect(startFormServes({ live: true, backend: "postgres", postgresWired: true, privacyLive: false })).toBe(false);
  });
});

describe("START_FORM_LIVE", () => {
  it("is off in this commit", () => {
    expect(START_FORM_LIVE).toBe(false);
  });

  it("cannot turn on before the postgres store is wired", () => {
    if (START_FORM_LIVE) expect(INTAKE_POSTGRES_WIRED).toBe(true);
  });

  it("is the only thing that moves the landing's Choose button off #get-started", () => {
    const landing = readFileSync(join(process.cwd(), "src/app/control/_components/landing.tsx"), "utf8");
    expect(landing).toContain('anchorTo={START_FORM_LIVE ? "/start" : "#get-started"}');
    expect(landing.match(/"\/start"/g)).toHaveLength(1);
  });
});
