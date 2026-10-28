import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Issue #85: signed-out /account shows the sign-in link form, and after a
 * request the one reply every address gets; the existing error lines still
 * render. Signed in, the page is the account page as before, with no form.
 * Composed through the real `page.tsx`, with the page's reads replaced (the
 * same set `pack-held.test.ts` replaces).
 */

const state = vi.hoisted(() => ({
  signedIn: false,
  scheduled: [] as Array<() => unknown>,
  redirects: [] as string[],
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers({ host: "localhost:3000", "x-forwarded-for": "203.0.113.7, 10.0.0.1" }),
}));
vi.mock("next/server", async (orig) => ({
  ...(await orig<typeof import("next/server")>()),
  after: (task: () => unknown) => void state.scheduled.push(task),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    state.redirects.push(to);
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("@/app/_lib/accounts/current-session", () => ({
  currentSession: async () => (state.signedIn ? { slug: "acme-roofing", accountId: "acct_a", email: "owner@acme.test" } : null),
}));
vi.mock("@/app/_lib/sites/store", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/sites/store")>()),
  loadProspect: async () => ({ slug: "acme-roofing", facts: { displayName: "Acme Roofing" } }),
}));
vi.mock("@/app/_lib/billing/store", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/billing/store")>()),
  loadSubscription: async (slug: string) => {
    const { emptySubscription } = await orig<typeof import("@/app/_lib/billing/store")>();
    return { ...emptySubscription(slug), state: "claimed", ownerEmail: "owner@acme.test" };
  },
}));
vi.mock("@/app/_lib/preview-token", () => ({
  mintPreviewToken: async () => {
    throw new Error("no preview secret here");
  },
}));
vi.mock("@/app/_lib/billing/bootstrap", () => ({ ensureBillingProvider: () => undefined, currentFakeBilling: vi.fn() }));
vi.mock("@/app/_lib/billing/sale-hold", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/billing/sale-hold")>()),
  saleHoldOf: async () => ({ held: false }),
}));
vi.mock("@/app/_lib/accounts/fact-confirm", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/accounts/fact-confirm")>()),
  loadFactsGate: async () => ({ kind: "off" }),
}));
vi.mock("@/app/_lib/accounts/tenant-state", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/accounts/tenant-state")>()),
  canceledSiteOf: async () => ({ kind: "up" }),
  profileManagerAccessOf: async () => false,
  tenantDomainOf: async () => ({ kind: "none" }),
}));
const requested = vi.hoisted(() => [] as Array<{ email: string; origin: string; client: string }>);
vi.mock("@/app/_lib/accounts/account-link", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/accounts/account-link")>()),
  requestAccountLinks: async (email: string, opts: { origin: string; client: string }) => {
    requested.push({ email, origin: opts.origin, client: opts.client });
    return { kind: "done", sent: [] };
  },
}));

const { default: AccountPage } = await import("./page");
const { requestAccountLinkAction } = await import("./sign-in-actions");
const { ACCOUNT_SIGN_IN_BUTTON, ACCOUNT_SIGN_IN_INTRO, accountLinkReplyLine } = await import("@/app/_lib/accounts/copy");

async function page(q: Record<string, string> = {}): Promise<string> {
  const html = renderToStaticMarkup(await AccountPage({ searchParams: Promise.resolve(q) }));
  return html.replace(/&#x27;/g, "'");
}

beforeEach(() => {
  state.signedIn = false;
  state.scheduled = [];
  state.redirects = [];
  requested.length = 0;
});

describe("signed-out /account (issue #85)", () => {
  it("renders the heading, the intro and the email form, and no reply before a request", async () => {
    const html = await page();
    expect(html).toContain("Not signed in");
    expect(html).toContain(ACCOUNT_SIGN_IN_INTRO);
    expect(html).toMatch(/<input[^>]*type="email"[^>]*name="email"/);
    expect(html).toContain(ACCOUNT_SIGN_IN_BUTTON);
    expect(html).not.toContain(accountLinkReplyLine());
    expect(html).not.toContain("password");
  });

  it("after a request: the one reply", async () => {
    expect(await page({ link: "sent" })).toContain(accountLinkReplyLine());
  });

  it("the existing error lines still render", async () => {
    const html = await page({ error: "signed_out" });
    expect(html).toContain('role="alert"');
    expect(html).toContain(ACCOUNT_SIGN_IN_BUTTON);
  });
});

describe("signed-in /account", () => {
  it("is the account page, with no sign-in form", async () => {
    state.signedIn = true;
    const html = await page({ link: "sent" });
    expect(html).toContain("Acme Roofing");
    expect(html).not.toContain("Not signed in");
    expect(html).not.toContain(ACCOUNT_SIGN_IN_BUTTON);
    expect(html).not.toContain(accountLinkReplyLine());
  });
});

describe("requestAccountLinkAction", () => {
  async function submit(email: string): Promise<string> {
    const form = new FormData();
    form.set("email", email);
    await expect(requestAccountLinkAction(form)).rejects.toThrow("NEXT_REDIRECT");
    return state.redirects.at(-1)!;
  }

  it("answers every address with the same redirect, and does the work after the response", async () => {
    const targets = [await submit("owner@acme.test"), await submit("nobody@example.com"), await submit("not-an-email")];
    expect(new Set(targets)).toEqual(new Set(["/account?link=sent"]));
    // Nothing ran inside the request; each request scheduled one task.
    expect(requested).toHaveLength(0);
    expect(state.scheduled).toHaveLength(3);
    for (const task of state.scheduled) await task();
    expect(requested.map((r) => r.email)).toEqual(["owner@acme.test", "nobody@example.com", "not-an-email"]);
    expect(requested[0]!.client).toBe("203.0.113.7");
  });
});
