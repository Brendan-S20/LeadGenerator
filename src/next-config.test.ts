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
