import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mintOperatorSession, OPS_TOKEN_MIN_LENGTH } from "@/app/_lib/ops/gate";

/**
 * The regenerate confirm page's promise to the operator (ADR-0023,
 * consequences): the attempt costs a model call whether or not it passes, and
 * the live site stays up. Rendered through the real page and the real
 * operator gate, as `prospects/[slug]/page.test.ts` does.
 */

const shared = vi.hoisted(() => ({ cookie: undefined as string | undefined }));

vi.mock("next/headers", () => ({
  cookies: () =>
    Promise.resolve({
      get: (name: string) => (name === "nl_ops_session" && shared.cookie !== undefined ? { name, value: shared.cookie } : undefined),
    }),
  // Issue #195: no page-GET mark from the middleware, so a refusal is the
  // 404 these tests assert (the sign-in screen is require-operator.test.ts).
  headers: () => Promise.resolve(new Headers()),
}));

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

import OpsGenerationConfirmPage from "./page";
import { REGENERATE_COST_AND_UPTIME, REGENERATE_WHAT } from "./copy";

const TOKEN = "e".repeat(OPS_TOKEN_MIN_LENGTH);
const saved = process.env.OPS_TOKEN;

beforeEach(() => {
  process.env.OPS_TOKEN = TOKEN;
  const s = mintOperatorSession({ env: { OPS_TOKEN: TOKEN } });
  if (s === null) throw new Error("expected a session");
  shared.cookie = s.value;
});

afterEach(() => {
  shared.cookie = undefined;
  if (saved === undefined) delete process.env.OPS_TOKEN;
  else process.env.OPS_TOKEN = saved;
});

async function render(action: string): Promise<string> {
  const element = await OpsGenerationConfirmPage({ searchParams: Promise.resolve({ action, slug: "vandenberg-roofing" }) });
  return renderToStaticMarkup(element).replaceAll("&#x27;", "'");
}

describe("/ops/generation/confirm, regenerate", () => {
  it("says the attempt costs a model call whether or not it passes, and that the live site stays up", async () => {
    const html = await render("regenerate");
    expect(REGENERATE_COST_AND_UPTIME).toContain("costs a model call whether or not the new version passes");
    expect(REGENERATE_COST_AND_UPTIME).toContain("The live site stays up the whole time.");
    expect(html).toContain(REGENERATE_COST_AND_UPTIME);
    expect(html).toContain(REGENERATE_WHAT);
    // The retired wording that described taking the site down is gone.
    expect(html).not.toContain("superseded and rebuilt at once");
  });

  it("a read-only session sees the words and no form", async () => {
    const html = await render("regenerate");
    expect(html).not.toContain("<form");
    expect(html).toContain("This session is read only.");
  });

  it("404s without a session", async () => {
    shared.cookie = undefined;
    await expect(render("regenerate")).rejects.toThrow("NEXT_NOT_FOUND");
  });
});
