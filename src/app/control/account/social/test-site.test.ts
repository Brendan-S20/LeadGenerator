import { afterEach, describe, expect, it, vi } from "vitest";

/** Issue #675: with the switch on for the test site, the social pages stay a 404 for everyone else. */

const state = vi.hoisted(() => ({ slug: null as string | null }));

vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("@/app/_lib/accounts/current-session", () => ({
  currentSession: async () => (state.slug ? { slug: state.slug, accountId: "acct_owner_session", email: "owner@fixture.test" } : null),
}));

const { default: SocialAccountsPage } = await import("./page");
const { connectSocialAction } = await import("./actions");

const show = () => SocialAccountsPage({ searchParams: Promise.resolve({}) });

afterEach(() => vi.unstubAllEnvs());

describe("/account/social with posting on for the test site only", () => {
  it("shows the page to the test site", async () => {
    vi.stubEnv("SOCIAL_TEST_SITES", "brendan-test-roofing");
    state.slug = "brendan-test-roofing";
    await expect(show()).resolves.toBeTruthy();
  });

  it("is a 404, and the action goes to /account, for another tenant and a visitor", async () => {
    vi.stubEnv("SOCIAL_TEST_SITES", "brendan-test-roofing");
    state.slug = "woodward-plumbing";
    await expect(show()).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(connectSocialAction()).rejects.toMatchObject({ to: "/account" });
    state.slug = null;
    await expect(show()).rejects.toThrow("NEXT_NOT_FOUND");
  });
});
