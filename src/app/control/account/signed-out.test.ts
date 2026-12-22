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
  /** Issue #799: on, checkout runs on Stripe and its completed-checkout read answers this. */
  stripe: null as null | { completed: boolean | Error },
  gate: { kind: "off" } as Record<string, unknown>,
  phone: undefined as string | undefined,
}));

vi.mock("@/lib/providers/billing", async (orig) => {
  const real = await orig<typeof import("@/lib/providers/billing")>();
  return {
    ...real,
    checkoutUsesStripe: (env: Parameters<typeof real.checkoutUsesStripe>[0]) => (state.stripe ? true : real.checkoutUsesStripe(env)),
    stripeBillingProvider: (opts: Parameters<typeof real.stripeBillingProvider>[0]) => ({
      ...real.stripeBillingProvider(opts),
      hasCompletedCheckout: async () => {
        if (state.stripe?.completed instanceof Error) throw state.stripe.completed;
        return state.stripe?.completed ?? false;
      },
    }),
  };
});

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
  loadProspect: async () => ({ slug: "acme-roofing", facts: { displayName: "Acme Roofing", phone: state.phone } }),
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
  loadFactsGate: async () => state.gate,
}));

const { default: AccountPage } = await import("./page");
const { CONTACT_INBOX } = await import("../_components/launch-flags");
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
  state.stripe = null;
  state.gate = { kind: "off" };
  state.phone = undefined;
});

describe("issue #799: the page says nothing was charged only after checking", () => {
  const LINE = "We couldn't start checkout. Nothing was charged. Try again later.";
  const q = { error: "checkout_unavailable" };

  it("signed in with no payment at Stripe: the approved line", async () => {
    state.session = { slug: "acme-roofing", accountId: "acct_a", email: "owner@acme.test" };
    state.stripe = { completed: false };
    expect(await page(q)).toContain(LINE);
  });

  it("a payment found, a failed read, or signed out: the generic line, never that one", async () => {
    const owner = { slug: "acme-roofing", accountId: "acct_a", email: "owner@acme.test" };
    for (const [session, completed] of [[owner, true], [owner, new Error("down")], [null, false]] as const) {
      state.session = session;
      state.stripe = { completed };
      const html = await page(q);
      expect(html).toContain("Something went wrong.");
      expect(html).not.toContain("Nothing was charged");
    }
  });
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

describe("issues #897 and #898: the error lines", () => {
  const owner = { slug: "acme-roofing", accountId: "acct_a", email: "owner@acme.test" };
  const BOX = {
    expired: "That link expired. Enter your email for a new one.",
    used: "That link was already used. Enter your email for a new one.",
    sign_in_failed: "Sign-in didn't finish. Try your link again, or enter your email for a new one.",
    signed_out: "Sign in again with your email.",
  };
  const CLAIM = {
    expired: "That link expired. Ask for a new one from your claim page.",
    used: "That link was already used. Ask for a new one from your claim page.",
    sign_in_failed: "Sign-in didn't finish. Try your link again, or ask for a new one from your claim page.",
  };

  it.each(Object.entries(BOX))("signed out, %s: points at the email box below it", async (error, line) => {
    const html = await page({ error });
    expect(html).toContain(line);
    expect(html.indexOf(line)).toBeLessThan(html.indexOf('type="email"'));
  });

  it.each(Object.entries(CLAIM))("signed out, %s for an address the box cannot mail: the claim-page line", async (error, line) => {
    expect(await page({ error: `${error}_unclaimed` })).toContain(line);
  });

  it.each(Object.entries(CLAIM))("signed in, %s has no email box, so its line is unchanged", async (error, line) => {
    state.session = owner;
    for (const code of [error, `${error}_unclaimed`]) {
      const html = await page({ error: code });
      expect(html).toContain(line);
      expect(html).not.toContain("Enter your email");
    }
  });

  it("a failed cancel says so only for cancel_failed, never for an unknown outcome", async () => {
    state.session = owner;
    const line = `We couldn't cancel your plan. Nothing changed. Try again, or email ${CONTACT_INBOX}.`;
    expect(await page({ error: "cancel_failed" })).toContain(line);
    const unknown = await page({ error: "cancel_unknown" });
    expect(unknown).toContain("Something went wrong.");
    expect(unknown).not.toContain("Nothing changed");
  });
});

describe("issue #896: the claimed line on Plan & domain", () => {
  const owner = { slug: "acme-roofing", accountId: "acct_a", email: "owner@acme.test" };

  it("points at My site, and a tenant with no phone keeps the earlier line", async () => {
    state.session = owner;
    state.gate = { kind: "needs_confirmation", factsVersion: "a".repeat(64), rows: [] };
    state.phone = "(231) 555-0142";
    const html = await page({ tab: "plan" });
    expect(html).toContain("Check the facts on My site. Plans open when you confirm them.");
    expect(html).toContain("Plans open when you confirm the facts on My site.");
    state.phone = undefined;
    expect(await page({ tab: "plan" })).toContain("Check the facts on your site below. Plans open when you confirm them.");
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
