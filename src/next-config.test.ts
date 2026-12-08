import { describe, expect, it } from "vitest";
import config, { MARKETING_ASSET_CACHE_CONTROL } from "../next.config";

/** Issue #274 item 2: the long cache on `/marketing/**` images, and nowhere it could reach a tenant host. */
describe("next.config headers", () => {
  it("gives /marketing images a 30 day public cache, on the control host only", async () => {
    const rules = await config.headers!();
    expect(rules).toHaveLength(1);
    const rule = rules[0]!;
    expect(rule.headers).toEqual([{ key: "Cache-Control", value: MARKETING_ASSET_CACHE_CONTROL }]);
    expect(MARKETING_ASSET_CACHE_CONTROL).toMatch(/^public, max-age=2592000\b/);
    expect(MARKETING_ASSET_CACHE_CONTROL).not.toContain("immutable");
    const source = new RegExp(`^${rule.source.replace(":path*", ".*")}$`);
    expect(source.test("/marketing/samples/tessaloma-plumbing/laptop-640.webp")).toBe(true);
    expect(source.test("/marketing/sms/shot.png")).toBe(true);
    expect(source.test("/marketing/missing")).toBe(false);
    expect(source.test("/ops/marketing/x.webp")).toBe(false);
    const host = new RegExp(`^${(rule.has![0] as { value: string }).value.replace("?<host>", "")}$`);
    expect(host.test("customerready.app")).toBe(true);
    expect(host.test("localhost")).toBe(true);
    expect(host.test("deploy-abc.vercel.app")).toBe(true);
    expect(host.test("alpha-roofing.customerready.app")).toBe(false);
    expect(host.test("evilcustomerready.app")).toBe(false);
  });
});

/** Issue #418: `/pricing` 404'd; it now sends the visitor to the home page plans, on the control host only. */
describe("next.config redirects", () => {
  it("sends /pricing to /#pricing with a temporary redirect, on the control host only", async () => {
    const rules = await config.redirects!();
    const rule = rules.find((r) => r.source === "/pricing")!;
    expect(rule.destination).toBe("/#pricing");
    expect(rule.permanent).toBe(false);
    const host = new RegExp(`^${(rule.has![0] as { value: string }).value.replace("?<host>", "")}$`);
    expect(host.test("customerready.app")).toBe(true);
    expect(host.test("alpha-roofing.customerready.app")).toBe(false);
    expect(host.test("evilcustomerready.app")).toBe(false);
  });

  // Issue #515: deployed, the confirm flow listed made-up businesses and kept nothing submitted.
  it("sends every /confirm path to /start on the deployed product hosts, and not locally or on a tenant", async () => {
    const rules = await config.redirects!();
    expect(rules).toHaveLength(2);
    const rule = rules.find((r) => r.source === "/confirm/:path*")!;
    expect(rule.destination).toBe("/start");
    expect(rule.permanent).toBe(false);
    const host = new RegExp(`^${(rule.has![0] as { value: string }).value.replace("?<host>", "")}$`);
    expect(host.test("customerready.app")).toBe(true);
    expect(host.test("deploy-abc.vercel.app")).toBe(true);
    expect(host.test("localhost")).toBe(false);
    expect(host.test("alpha-roofing.customerready.app")).toBe(false);
    expect(host.test("evilcustomerready.app")).toBe(false);
  });
});
