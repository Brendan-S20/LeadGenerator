import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Issue #85: the signed-out /account page's sign-in link form, and its
 * action. The page composes through the real `page.tsx` and `view.tsx` with
 * its reads replaced, as `pack-held.test.ts` does; the action runs with
 * `after()` captured, so the test can see that nothing of the work happens
 * before the redirect and that every request gets the same one.
 */

const state = vi.hoisted(() => ({
  signedIn: false,
  headers: new Headers(),
  scheduled: [] as Array<() => Promise<void>>,
  calls: [] as Array<{ email: string; origin: string; ip: string }>,
}));

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => state.headers }));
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
vi.mock("@/app/_lib/accounts/account-link", () => ({
  requestAccountLinks: async (email: string, opts: { origin: string; ip: string }) => {
    state.calls.push({ email, origin: opts.origin, ip: opts.ip });
    return [];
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
const { originFromHeaders } = await import("@/app/_lib/origin");
const { ACCOUNT_LINK_BUTTON, ACCOUNT_LINK_LABEL, ACCOUNT_SIGNED_OUT_LINE, accountLinkSentLine } = await import("@/app/_lib/accounts/copy");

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
    return (err as { to?: string }).to ?? "";
  }
  return "";
}

beforeEach(() => {
  state.signedIn = false;
  state.headers = new Headers({ host: "localhost:3000", "x-forwarded-for": "203.0.113.7, 10.0.0.1" });
  state.scheduled = [];
  state.calls = [];
});

describe("signed-out /account: the sign-in link form", () => {
  it("renders the heading, the line, and one email form; no reply until one was asked for", async () => {
    const html = await page();
    expect(html).toContain("Not signed in");
    expect(html).toContain(ACCOUNT_SIGNED_OUT_LINE);
    expect(html).toContain(ACCOUNT_LINK_LABEL);
    expect(html).toContain(ACCOUNT_LINK_BUTTON);
    expect(html).toContain('name="email"');
    expect(html).toContain('type="email"');
    expect(html).not.toContain(accountLinkSentLine());
    expect(html).not.toContain("Use the link from your claim email");
  });

  it("after a request: the one reply, once", async () => {
    const html = await page({ link: "sent" });
    expect(html.split(accountLinkSentLine()).length - 1).toBe(1);
  });

  it("the existing error lines still render", async () => {
    expect(await page({ error: "used" })).toContain('role="alert"');
    expect(await page({ error: "signed_out" })).toContain('role="alert"');
  });

  it("signed in: the account page as before, with no sign-in form and no reply", async () => {
    state.signedIn = true;
    const html = await page({ link: "sent" });
    expect(html).not.toContain("Not signed in");
    expect(html).toContain("Acme Roofing");
    expect(html).not.toContain(ACCOUNT_LINK_BUTTON);
    expect(html).not.toContain(accountLinkSentLine());
  });
});

describe("requestAccountLinkAction", () => {
  it("every address gets the same redirect, and no work runs before it", async () => {
    const targets = [];
    for (const email of ["owner@acme.test", "stranger@example.com", "not an email", ""]) targets.push(await submit(email));
    expect(new Set(targets)).toEqual(new Set(["/account?link=sent"]));
    expect(state.calls).toHaveLength(0);
    expect(state.scheduled).toHaveLength(4);
  });

  it("after the response: the address as typed, the client's first forwarded address, and the origin the claim flow uses", async () => {
    await submit("Owner@Acme.test");
    await state.scheduled[0]?.();
    expect(state.calls).toEqual([{ email: "Owner@Acme.test", origin: originFromHeaders(state.headers), ip: "203.0.113.7" }]);
  });
});
