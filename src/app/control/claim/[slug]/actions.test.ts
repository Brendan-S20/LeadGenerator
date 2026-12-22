import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RequestMagicLinkResult } from "@/app/_lib/accounts/claim";

/**
 * Issue #895: "Send My Link" sits under the whole plan ladder, and the answer
 * sits with it. A redirect with no fragment lands at the top of the page, so
 * the owner sees nothing happen. Every answer goes back to the block itself.
 */

const answer = vi.hoisted(() => ({ value: { ok: true } as unknown }));

vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "customerready.app" }) }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(url);
  },
}));
vi.mock("@/app/_lib/accounts/claim", () => ({ requestMagicLink: async () => answer.value as RequestMagicLinkResult }));

const { requestMagicLinkAction } = await import("./actions");

async function landsOn(result: unknown): Promise<URL> {
  answer.value = result;
  const form = new FormData();
  form.set("email", "owner@example.com");
  try {
    await requestMagicLinkAction("acme-roofing", "tok", form);
  } catch (err) {
    return new URL((err as Error).message, "https://customerready.app");
  }
  throw new Error("no redirect");
}

describe("issue #895: the claim form's answer is where the page lands", () => {
  beforeEach(() => {
    answer.value = { ok: true };
  });

  it.each([
    ["sent", { ok: true }],
    ["a bad email", { ok: false, reason: "invalid_email" }],
    ["a throttled send", { ok: false, reason: "rate_limited", retryAfterSeconds: 600 }],
  ])("%s lands on #send-link", async (_name, result) => {
    const url = await landsOn(result);
    expect(url.pathname).toBe("/claim/acme-roofing");
    expect(url.searchParams.get("k")).toBe("tok");
    expect(url.hash).toBe("#send-link");
  });

  it("an unknown slug still goes to the bare path, the page's own 404", async () => {
    const url = await landsOn({ ok: false, reason: "unknown_slug" });
    expect(url.pathname + url.search + url.hash).toBe("/claim/acme-roofing");
  });
});
