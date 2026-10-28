import { describe, expect, it } from "vitest";
import { targetsProductionDb } from "./prod-guard";

describe("targetsProductionDb (#96)", () => {
  it("is true for postgres mode on any hosted Supabase project, and on the live project ref", () => {
    expect(targetsProductionDb({ DATA_BACKEND: "postgres", SUPABASE_URL: "https://elbcbgvlkhavoebnepes.supabase.co" })).toBe(true);
    expect(targetsProductionDb({ DATA_BACKEND: "postgres", SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co" })).toBe(true);
    expect(targetsProductionDb({ DATA_BACKEND: "postgres", SUPABASE_URL: "https://x.supabase.com/" })).toBe(true);
    expect(targetsProductionDb({ DATA_BACKEND: "postgres", SUPABASE_URL: "http://proxy.local/elbcbgvlkhavoebnepes" })).toBe(true);
  });

  it("treats a missing or unparseable URL in postgres mode as production, never as safe", () => {
    expect(targetsProductionDb({ DATA_BACKEND: "postgres" })).toBe(true);
    expect(targetsProductionDb({ DATA_BACKEND: "postgres", SUPABASE_URL: "not a url" })).toBe(true);
  });

  it("is false for files mode and for a local PostgREST", () => {
    expect(targetsProductionDb({})).toBe(false);
    expect(targetsProductionDb({ DATA_BACKEND: "files", SUPABASE_URL: "https://elbcbgvlkhavoebnepes.supabase.co" })).toBe(false);
    expect(targetsProductionDb({ DATA_BACKEND: "postgres", SUPABASE_URL: "http://127.0.0.1:54321" })).toBe(false);
    expect(targetsProductionDb({ DATA_BACKEND: "postgres", SUPABASE_URL: "http://evil-supabase.co.local" })).toBe(false);
  });
});
