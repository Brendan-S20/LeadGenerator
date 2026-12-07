import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Issue #85: the signed-out /account carries one email field and one button
 * that asks for a sign-in link, and its action answers every address the same
 * way: one redirect, one line, the work after the response. A signed-in render
 * shows none of it.
 *
 * Composed through the real `page.tsx` and `view.tsx`, with the page's reads
 * replaced as in `pack-held.test.ts`.
 */

const state = vi.hoisted(() => ({
  session: null as null | { slug: string; accountId: string; email: string },
  scheduled: [] as Array<() => Promise<void>>,
  calls: [] as Array<{ email: string; origin: string; client: string }>,
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers({ host: "localhost:3000", "x-forwarded-for": "203.0.113.7, 10.0.0.1" }),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("next/server", async (orig) => ({
  ...(await orig<typeof import("next/server")>()),
  after: (task: () => Promise<void>) => {
    state.scheduled.push(task);
  },
}));
vi.mock("@/app/_lib/accounts/account-link", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/accounts/account-link")>()),
  // The admission (address check, throttle) runs in the request; the lookup and send after it.
  admitAccountLink: async (email: string, opts: { origin: string; client: string }) => {
    if (email === "spam@acme.test") return { kind: "rate_limited", retryAfterSeconds: 7 * 60 + 5 };
    if (email === "spent@acme.test") return { kind: "rate_limited" };
    if (email === "not-an-email" || email === "") return { kind: "invalid_email" };
    return {
      kind: "admitted",
      run: async () => {
        state.calls.push({ email, origin: opts.origin, client: opts.client });
        if (email === "boom@acme.test") throw new Error("db down");
        return email === "owner@acme.test" ? { kind: "done", sent: ["acme-roofing"] } : { kind: "done", sent: [] };
      },
    };
  },
}));
vi.mock("@/app/_lib/accounts/current-session", () => ({
  currentSession: async () => state.session,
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
vi.mock("@/app/_lib/accounts/tenant-state", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/accounts/tenant-state")>()),
  canceledSiteOf: async () => ({ kind: "up" }),
  profileManagerAccessOf: async () => false,
  tenantDomainOf: async () => ({ kind: "none" }),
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

const { default: AccountPage } = await import("./page");
const { requestAccountLinkAction } = await import("./sign-in-actions");
const { ACCOUNT_LINK_BUTTON, ACCOUNT_LINK_EMAIL_LABEL, ACCOUNT_SIGNED_OUT_LINE, accountLinkSentLine } = await import("@/app/_lib/accounts/copy");

async function page(q: Record<string, string> = {}): Promise<string> {
  const html = renderToStaticMarkup(await AccountPage({ searchParams: Promise.resolve(q) }));
  return html.replace(/&#x27;/g, "'");
}

async function submit(email: string): Promise<string> {
  const form = new FormData();
  form.set("email", email);
  try {
    await requestAccountLinkAction(form);
  } catch (err) {
    return (err as { to: string }).to;
  }
  throw new Error("the action did not redirect");
}

beforeEach(() => {
  state.session = null;
  state.scheduled = [];
  state.calls = [];
});

describe("signed-out /account: the sign-in link form", () => {
  it("renders the heading, the line, one email field and the button, posting to the action", async () => {
    const html = await page();
    expect(html).toContain("Not signed in");
    expect(html).toContain(ACCOUNT_SIGNED_OUT_LINE);
    expect(html).toContain(ACCOUNT_LINK_EMAIL_LABEL);
    expect(html).toContain(ACCOUNT_LINK_BUTTON);
    expect(html.match(/<input/g)).toHaveLength(1);
    expect(html).toContain('type="email"');
    expect(html).toContain('name="email"');
    expect(html).not.toContain(accountLinkSentLine());
    expect(html).not.toContain("Use the link from your claim email");
    // Issue #476: the way out for a visitor with no site.
    expect(html).toContain('No site yet? <a href="/start">Get your site started</a>');
  });

  it("after a request, shows the one generic line above the form", async () => {
    const html = await page({ link: "sent" });
    expect(html).toContain("If that email owns a CustomerReady site, a sign-in link is on its way. It works once and expires in 15 minutes.");
    expect(html).toContain(ACCOUNT_LINK_BUTTON);
  });

  it("still shows the existing error lines", async () => {
    const html = await page({ error: "expired" });
    expect(html).toContain('role="alert"');
  });

  it("signed in: no form, no signed-out line", async () => {
    state.session = { slug: "acme-roofing", accountId: "acct_a", email: "owner@acme.test" };
    const html = await page();
    expect(html).not.toContain("Not signed in");
    expect(html).not.toContain(ACCOUNT_LINK_BUTTON);
    expect(html).not.toContain(ACCOUNT_SIGNED_OUT_LINE);
    expect(html).toContain("owner@acme.test");
  });
});

describe("requestAccountLinkAction: the same answer for every address", () => {
  it("an owner, a stranger, a malformed and an empty address all redirect to the same place, and the send runs after the response", async () => {
    const targets = new Set<string>();
    for (const email of ["owner@acme.test", "stranger@example.com", "not-an-email", ""]) {
      targets.add(await submit(email));
    }
    expect([...targets]).toEqual(["/account?link=sent"]);
    // Nothing was looked up or sent in the request itself; only admitted addresses are scheduled.
    expect(state.calls).toHaveLength(0);
    expect(state.scheduled).toHaveLength(2);
    for (const task of state.scheduled) await task();
    expect(state.calls.map((c) => c.email)).toEqual(["owner@acme.test", "stranger@example.com"]);
    expect(state.calls[0]).toMatchObject({ origin: "https://localhost:3000", client: "203.0.113.7" });
  });

  it("issue #103: a throttled request is told when to try again, never the sent line", async () => {
    expect(await submit("spam@acme.test")).toBe("/account?link=wait&retry=8");
    expect(await submit("spent@acme.test")).toBe("/account?link=wait");
    expect(state.scheduled).toHaveLength(0);
    const html = await page({ link: "wait", retry: "8" });
    expect(html).toContain("Too many requests. Try again in about 8 minutes.");
    expect(html).not.toContain(accountLinkSentLine());
    expect(await page({ link: "wait", retry: "1" })).toContain("Too many requests. Try again in about 1 minute.");
    // A retry that is not whole minutes is never echoed.
    const odd = await page({ link: "wait", retry: "<b>9</b>" });
    expect(odd).toContain("Too many requests. Try again in a few minutes.");
    expect(odd).not.toContain("<b>9");
  });

  it("a failure after the response never reaches the visitor", async () => {
    expect(await submit("boom@acme.test")).toBe("/account?link=sent");
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(state.scheduled[0]!()).resolves.toBeUndefined();
    expect(state.calls.map((c) => c.email)).toEqual(["boom@acme.test"]);
    // The error's kind only, never the address.
    expect(errors.mock.calls.flat().join(" ")).not.toContain("boom@acme.test");
    errors.mockRestore();
  });
});
