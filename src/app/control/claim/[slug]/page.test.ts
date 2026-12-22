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
const hold = vi.hoisted(() => ({ value: { held: false } as { held: false } | { held: true; why: "pack_held" | "no_site" | "no_inputs" | "read_failed" } }));
vi.mock("@/app/_lib/billing/sale-hold", () => ({ saleHoldOf: async () => hold.value }));
vi.mock("./actions", () => {
  const requestMagicLinkAction = async () => undefined;
  requestMagicLinkAction.bind = (_this: unknown, ...args: unknown[]) => {
    seen.bound.push(args);
    return async () => undefined;
  };
  return { requestMagicLinkAction };
});

vi.mock("./result-in-view", async () => {
  const { createElement } = await import("react");
  return { ResultInView: ({ target }: { target: string }) => createElement("i", { "data-in-view": target }) };
});

const { mintPreviewToken } = await import("@/app/_lib/preview-token");
const { default: ClaimPage, generateMetadata } = await import("./page");
const { metadata: notFoundMetadata } = await import("./not-found");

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

describe("issue #103: a throttled claim link says when to try again", () => {
  it("rate_limited with a retry names the minutes, never 'Something went wrong'", async () => {
    const k = await mintPreviewToken("vandenberg-roofing");
    const html = await render("vandenberg-roofing", { k, error: "rate_limited", retry: "42" });
    expect(html).toContain("Too many requests. Try again in about 42 minutes.");
    expect(html).not.toContain("Something went wrong");
    expect(await render("vandenberg-roofing", { k, error: "rate_limited" })).toContain("Too many requests. Try again in a few minutes.");
  });
});

describe("PB1a: the claim page for a held tenant, after the share token verifies", () => {
  const withHold = async <T,>(value: typeof hold.value, run: () => Promise<T>): Promise<T> => {
    hold.value = value;
    try {
      return await run();
    } finally {
      hold.value = { held: false };
    }
  };

  it("pins the title and the line character for character", async () => {
    const { PACK_HELD_LINE, PACK_HELD_TITLE } = await import("@/app/_lib/accounts/copy");
    expect(PACK_HELD_TITLE).toBe("Not open yet");
    expect(PACK_HELD_LINE).toBe("Plans are not open yet for businesses like yours.");
  });

  it("pack_held: the approved title and line, no form, nothing bound", async () => {
    const k = await mintPreviewToken("vandenberg-roofing");
    const before = seen.bound.length;
    const html = (await withHold({ held: true, why: "pack_held" }, () => outcome("vandenberg-roofing", { k }))).replace(/&#x27;/g, "'");
    expect(html).toContain('<h1 class="np-h1">Not open yet</h1>');
    expect(html.split("Plans are not open yet for businesses like yours.")).toHaveLength(2);
    expect(html).not.toContain("<form");
    expect(html).not.toContain("There is no site to claim at this link.");
    expect(seen.bound.length).toBe(before);
  });

  it("without a valid token a held tenant is still the one 404: no pack leaks", async () => {
    const probes: Record<string, string>[] = [{}, { k: "" }, { k: await mintPreviewToken("other-roofing") }];
    for (const q of probes) {
      expect(await withHold({ held: true, why: "pack_held" }, () => outcome("vandenberg-roofing", q))).toBe("NEXT_NOT_FOUND");
    }
  });

  it("no_site and no_inputs keep the existing 404; read_failed shows the approved generic line", async () => {
    const k = await mintPreviewToken("vandenberg-roofing");
    for (const why of ["no_site", "no_inputs"] as const) {
      expect(await withHold({ held: true, why }, () => outcome("vandenberg-roofing", { k })), why).toBe("NEXT_NOT_FOUND");
    }
    const html = (await withHold({ held: true, why: "read_failed" }, () => outcome("vandenberg-roofing", { k }))).replace(/&#x27;/g, "'");
    expect(html).toContain("Something went wrong. Try again.");
    expect(html).not.toContain("Plans are not open yet for businesses like yours.");
    expect(html).not.toContain("Not open yet");
    expect(html).not.toContain("<form");
  });
});

describe("issue #502: a refused link gets the not-found metadata from the page too", () => {
  const meta = (slug: string, q: Record<string, string>) =>
    generateMetadata({ params: Promise.resolve({ slug }), searchParams: Promise.resolve(q) });

  it("for a bad, missing or unknown-slug token", async () => {
    expect(await meta("vandenberg-roofing", {})).toEqual(notFoundMetadata);
    expect(await meta("vandenberg-roofing", { k: "abc" })).toEqual(notFoundMetadata);
    expect(await meta("nobody", { k: await mintPreviewToken("nobody") })).toEqual(notFoundMetadata);
  });

  it("for a good token with nothing to claim, but not for a real claim page", async () => {
    const k = await mintPreviewToken("vandenberg-roofing");
    for (const why of ["no_site", "no_inputs"] as const) {
      hold.value = { held: true, why };
      expect(await meta("vandenberg-roofing", { k })).toEqual(notFoundMetadata);
    }
    for (const value of [{ held: false } as const, { held: true, why: "pack_held" } as const]) {
      hold.value = value;
      expect(await meta("vandenberg-roofing", { k })).toEqual({ referrer: "no-referrer", robots: { index: false, follow: false } });
    }
    hold.value = { held: false };
  });
});

describe("issue #895: the #send-link block holds the answer", () => {
  it.each([
    ["sent", { sent: "1" }, "Check your email"],
    ["an error", { error: "invalid_email" }, "look like an email address"],
  ])("%s renders inside it, after the plans", async (_name, q, words) => {
    const k = await mintPreviewToken("vandenberg-roofing");
    const html = await render("vandenberg-roofing", { k, ...(q as Record<string, string>) });
    const block = html.indexOf('id="send-link"');
    expect(block).toBeGreaterThan(html.indexOf("Foundation"));
    expect(html.indexOf(words)).toBeGreaterThan(block);
  });
});

describe("issue #895: only an answered form is scrolled to", () => {
  it("asks for the block after sent or error, never on a first visit", async () => {
    const k = await mintPreviewToken("vandenberg-roofing");
    const asked = 'data-in-view="send-link"';
    expect(await render("vandenberg-roofing", { k })).not.toContain(asked);
    expect(await render("vandenberg-roofing", { k, sent: "1" })).toContain(asked);
    expect(await render("vandenberg-roofing", { k, error: "invalid_email" })).toContain(asked);
  });
});
