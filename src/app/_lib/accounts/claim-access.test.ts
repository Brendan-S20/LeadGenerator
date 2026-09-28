import { describe, expect, it } from "vitest";
import { mintPreviewToken } from "@/app/_lib/preview-token";
import { checkClaimAccess, claimPath, withClaimToken } from "./claim-access";

const ENV = { PREVIEW_SHARE_SECRET: "s".repeat(40) };
const PROSPECT = { slug: "vandenberg-roofing", facts: { displayName: "Vandenberg Roofing" } } as never;
const load = async (slug: string) => (slug === "vandenberg-roofing" ? PROSPECT : null);

describe("checkClaimAccess (security review H1, ADR-0008)", () => {
  it("admits the slug's own live token", async () => {
    const token = await mintPreviewToken("vandenberg-roofing", { env: ENV });
    expect(await checkClaimAccess("vandenberg-roofing", token, { env: ENV, load })).toEqual({ ok: true, prospect: PROSPECT });
  });

  it("one refusal, with no detail, for every other case, and reads no prospect before the token verifies", async () => {
    const reads: string[] = [];
    const counting = async (slug: string) => {
      reads.push(slug);
      return load(slug);
    };
    const own = await mintPreviewToken("vandenberg-roofing", { env: ENV });
    const other = await mintPreviewToken("other-roofing", { env: ENV });
    const expired = await mintPreviewToken("vandenberg-roofing", { env: ENV, now: new Date(Date.now() - 60 * 24 * 3600 * 1000) });
    const unknown = await mintPreviewToken("ghost-slug", { env: ENV });
    const cases: Array<[string, string | null | undefined, Record<string, string>]> = [
      ["vandenberg-roofing", null, ENV],
      ["vandenberg-roofing", undefined, ENV],
      ["vandenberg-roofing", "", ENV],
      ["vandenberg-roofing", own.slice(0, -1) + (own.endsWith("A") ? "B" : "A"), ENV],
      ["vandenberg-roofing", other, ENV],
      ["vandenberg-roofing", expired, ENV],
      ["vandenberg-roofing", own, {}],
      ["../etc", own, ENV],
    ];
    for (const [slug, token, env] of cases) expect(await checkClaimAccess(slug, token, { env, load: counting })).toEqual({ ok: false });
    expect(reads).toEqual([]);
    // A valid token for a slug with no prospect: the same answer.
    expect(await checkClaimAccess("ghost-slug", unknown, { env: ENV, load: counting })).toEqual({ ok: false });
  });
});

describe("claimPath and withClaimToken", () => {
  it("claimPath carries the token and any extra query", () => {
    expect(claimPath("vandenberg-roofing", "1.abc.def", { sent: "1" })).toBe("/claim/vandenberg-roofing?k=1.abc.def&sent=1");
  });

  it("adds the token to exactly the owner block's two claim links for this slug", () => {
    const html =
      '<a class="btn solid" href="https://app.customerready.app/claim/vandenberg-roofing"><span>Claim This Site</span></a>' +
      '<a href="https://app.customerready.app/claim/vandenberg-roofing#report">Something wrong above?</a>' +
      '<a href="https://app.customerready.app/claim/other-roofing">x</a><a href="/about">About</a>';
    const out = withClaimToken(html, "vandenberg-roofing", "1.abc.D_e-f");
    expect(out).toContain('href="https://app.customerready.app/claim/vandenberg-roofing?k=1.abc.D_e-f"');
    expect(out).toContain('href="https://app.customerready.app/claim/vandenberg-roofing?k=1.abc.D_e-f#report"');
    expect(out).toContain('href="https://app.customerready.app/claim/other-roofing"');
    expect(out).toContain('href="/about"');
  });

  it("leaves the document unchanged for a missing or non url-safe token", () => {
    const html = '<a href="https://app.customerready.app/claim/vandenberg-roofing">x</a>';
    expect(withClaimToken(html, "vandenberg-roofing", null)).toBe(html);
    expect(withClaimToken(html, "vandenberg-roofing", '1.a"><script>x</script>')).toBe(html);
  });
});
