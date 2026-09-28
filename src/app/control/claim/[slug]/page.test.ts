import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * /claim/<slug> admits exactly who the preview admits (security review
 * 2026-09-28, H1; ADR-0008 decision 1): the slug's own share token. Every
 * other case is the same `notFound()`, and the token rides on to the server
 * action as a bound argument.
 */

const seen = vi.hoisted(() => ({ bound: [] as unknown[][] }));

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw Object.assign(new Error("NEXT_NOT_FOUND"), { digest: "NEXT_NOT_FOUND" });
  },
  redirect: () => {
    throw new Error("NEXT_REDIRECT");
  },
}));
vi.mock("@/app/_lib/sites/store", () => ({
  loadProspect: async (slug: string) =>
    slug === "vandenberg-roofing" ? { slug, facts: { displayName: "Vandenberg Roofing", city: "Grand Rapids", phone: "(616) 555-0100" } } : null,
}));
vi.mock("@/app/_lib/billing/store", () => ({ loadSubscription: async () => ({ ownerEmail: null, state: "none" }) }));
vi.mock("./actions", () => {
  const requestMagicLinkAction = async () => undefined;
  requestMagicLinkAction.bind = (_this: unknown, ...args: unknown[]) => {
    seen.bound.push(args);
    return async () => undefined;
  };
  return { requestMagicLinkAction };
});

const { mintPreviewToken } = await import("@/app/_lib/preview-token");
const { default: ClaimPage } = await import("./page");

beforeAll(() => {
  process.env.PREVIEW_SHARE_SECRET = "c".repeat(40);
});
afterAll(() => {
  delete process.env.PREVIEW_SHARE_SECRET;
});

async function render(slug: string, q: Record<string, string>): Promise<string> {
  return renderToStaticMarkup(await ClaimPage({ params: Promise.resolve({ slug }), searchParams: Promise.resolve(q) }));
}

async function outcome(slug: string, q: Record<string, string>): Promise<string> {
  try {
    return await render(slug, q);
  } catch (err) {
    return (err as Error).message;
  }
}

describe("ClaimPage gate", () => {
  it("renders the claim page for the slug's own token, and binds slug and token to the action", async () => {
    const k = await mintPreviewToken("vandenberg-roofing");
    const html = await render("vandenberg-roofing", { k });
    expect(html).toContain("Vandenberg Roofing");
    expect(html).toContain("(616) 555-0100");
    expect(seen.bound.at(-1)).toEqual(["vandenberg-roofing", k]);
  });

  it("the same notFound for no token, a bad token, another slug's token, an expired token and an unknown slug", async () => {
    const own = await mintPreviewToken("vandenberg-roofing");
    const cases: Array<[string, Record<string, string>]> = [
      ["vandenberg-roofing", {}],
      ["vandenberg-roofing", { k: "" }],
      ["vandenberg-roofing", { k: own.slice(0, -2) + "zz" }],
      ["vandenberg-roofing", { k: await mintPreviewToken("other-roofing") }],
      ["vandenberg-roofing", { k: await mintPreviewToken("vandenberg-roofing", { now: new Date(Date.now() - 40 * 24 * 3600 * 1000) }) }],
      ["ghost-slug", { k: await mintPreviewToken("ghost-slug") }],
      ["ghost-slug", {}],
    ];
    for (const [slug, q] of cases) expect(await outcome(slug, q), `${slug} ${JSON.stringify(q)}`).toBe("NEXT_NOT_FOUND");
  });
});
