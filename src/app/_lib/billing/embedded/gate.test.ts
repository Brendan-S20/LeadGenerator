import { describe, expect, it } from "vitest";
import { LIVE_PROJECT_REF } from "@/lib/env/prod-guard";
import { EMBEDDED_BILLING_SLUGS, embeddedGate } from "./gate";

const SLUG = "brendan-test-roofing";
const open = { NODE_ENV: "test", EMBEDDED_BILLING_ENABLED: "true", STRIPE_SECRET_KEY: "sk_test_abc123", STRIPE_PUBLISHABLE_KEY: "pk_test_abc123" };

describe("embedded billing gate: default off, every condition refuses on its own", () => {
  it("opens only with every condition met", () => {
    expect(embeddedGate(SLUG, open)).toEqual({ open: true, publishableKey: "pk_test_abc123" });
  });
  it("is off with no environment at all", () => expect(embeddedGate(SLUG, {})).toEqual({ open: false, why: "flag_off" }));
  it.each(["True", "1", "yes", "", " true"])("flag %j is off", (v) => expect(embeddedGate(SLUG, { ...open, EMBEDDED_BILLING_ENABLED: v })).toEqual({ open: false, why: "flag_off" }));
  it("refuses a production deploy", () => expect(embeddedGate(SLUG, { ...open, VERCEL_ENV: "production" })).toEqual({ open: false, why: "production_deploy" }));
  it.each(["Production", "PRODUCTION", " production "])("refuses VERCEL_ENV %j whatever its case", (v) => {
    expect(embeddedGate(SLUG, { ...open, VERCEL_ENV: v })).toEqual({ open: false, why: "production_deploy" });
    expect(embeddedGate(SLUG, { ...open, VERCEL: "1", VERCEL_ENV: "preview", VERCEL_TARGET_ENV: v })).toEqual({ open: false, why: "production_deploy" });
  });
  it.each(["production", "Production"])("refuses a production build off Vercel (NODE_ENV %j), even with test keys and a safe database", (v) =>
    expect(embeddedGate(SLUG, { ...open, NODE_ENV: v })).toEqual({ open: false, why: "production_deploy" }));
  it.each([undefined, "", "staging"])("refuses when nothing shows it is not production (NODE_ENV %j)", (v) =>
    expect(embeddedGate(SLUG, { ...open, NODE_ENV: v })).toEqual({ open: false, why: "deploy_not_known" }));
  it.each(["prod", "staging"])("refuses an unknown VERCEL_ENV %j", (v) => expect(embeddedGate(SLUG, { ...open, VERCEL_ENV: v })).toEqual({ open: false, why: "deploy_not_known" }));
  it("refuses a preview label off Vercel", () => expect(embeddedGate(SLUG, { ...open, NODE_ENV: "production", VERCEL_ENV: "preview" })).toEqual({ open: false, why: "deploy_not_known" }));
  it("allows local development and a Vercel preview", () => {
    expect(embeddedGate(SLUG, { ...open, NODE_ENV: "development" }).open).toBe(true);
    expect(embeddedGate(SLUG, { ...open, NODE_ENV: "development", VERCEL_ENV: "development" }).open).toBe(true);
    expect(embeddedGate(SLUG, { ...open, NODE_ENV: "production", VERCEL: "1", VERCEL_ENV: "preview" }).open).toBe(true);
  });
  it("holds exactly one slug", () => expect(EMBEDDED_BILLING_SLUGS).toEqual([SLUG]));
  it.each(["reds-roofing", "vandenberg-roofing", "pb-cpa", "", null, undefined])("refuses slug %j", (s) => expect(embeddedGate(s, open)).toEqual({ open: false, why: "slug_not_allowed" }));
  it("refuses a live secret key", () => expect(embeddedGate(SLUG, { ...open, STRIPE_SECRET_KEY: "sk_live_abc123" })).toEqual({ open: false, why: "secret_key_not_test" }));
  it("refuses a restricted key", () => expect(embeddedGate(SLUG, { ...open, STRIPE_SECRET_KEY: "rk_test_abc123" })).toEqual({ open: false, why: "secret_key_not_test" }));
  it("refuses a missing secret key", () => expect(embeddedGate(SLUG, { ...open, STRIPE_SECRET_KEY: undefined })).toEqual({ open: false, why: "secret_key_not_test" }));
  it("refuses a live publishable key", () => expect(embeddedGate(SLUG, { ...open, STRIPE_PUBLISHABLE_KEY: "pk_live_abc123" })).toEqual({ open: false, why: "publishable_key_not_test" }));
  it("refuses a missing publishable key", () => expect(embeddedGate(SLUG, { ...open, STRIPE_PUBLISHABLE_KEY: "" })).toEqual({ open: false, why: "publishable_key_not_test" }));
  it("refuses a database that names the live project", () => {
    expect(embeddedGate(SLUG, { ...open, SUPABASE_URL: `https://${LIVE_PROJECT_REF}.supabase.co` })).toEqual({ open: false, why: "database_not_safe" });
    expect(embeddedGate(SLUG, { ...open, DATA_BACKEND: "postgres", SUPABASE_URL: `https://${LIVE_PROJECT_REF}.supabase.co` })).toEqual({ open: false, why: "database_not_safe" });
  });
  it("refuses a hosted Supabase host, an unparseable URL, and postgres with no URL (fail closed)", () => {
    expect(embeddedGate(SLUG, { ...open, DATA_BACKEND: "postgres", SUPABASE_URL: "https://someotherref.supabase.co" }).open).toBe(false);
    expect(embeddedGate(SLUG, { ...open, DATA_BACKEND: "postgres", SUPABASE_URL: "not a url" }).open).toBe(false);
    expect(embeddedGate(SLUG, { ...open, DATA_BACKEND: "postgres" }).open).toBe(false);
  });
  it("allows a local scratch Postgres", () => expect(embeddedGate(SLUG, { ...open, DATA_BACKEND: "postgres", SUPABASE_URL: "http://127.0.0.1:54321" }).open).toBe(true));
});
