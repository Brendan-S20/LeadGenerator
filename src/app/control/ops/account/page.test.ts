import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  hashOperatorSecret,
  mintOperatorSession,
  mintWriteSession,
  OPS_SESSION_MAX_AGE_SECONDS,
  OPS_TOKEN_MIN_LENGTH,
} from "@/app/_lib/ops/gate";
import { opsCsrfToken } from "@/app/_lib/ops/csrf";
import { inMemoryOpsAccounts, installOpsAccounts } from "@/app/_lib/ops/accounts-db";

/**
 * /ops/account (ADR-0029 decision 8): the signed-in operator's own account.
 * A write session sees its name, email and the password change form, which
 * posts to the one allowlisted handler with the session-bound token. A
 * read-only session sees no form. Rendered through the real page and gate.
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

import OpsAccountPage from "../settings/page";
import { ACCOUNT_RESULT_TEXT } from "./copy";

const TOKEN = "e".repeat(OPS_TOKEN_MIN_LENGTH);
const SECRET = "z".repeat(40);
const savedToken = process.env.OPS_TOKEN;
const savedSecret = process.env.OPS_SESSION_SIGNING_SECRET;

let writeCookie: string;

beforeEach(async () => {
  process.env.OPS_TOKEN = TOKEN;
  process.env.OPS_SESSION_SIGNING_SECRET = SECRET;
  const accounts = inMemoryOpsAccounts();
  const op = await accounts.createEmailOperator({
    displayName: "Dana Ops",
    email: "dana@example.com",
    secretScrypt: hashOperatorSecret("heron at the cold lake 41"),
    passwordChangedAt: new Date("2026-09-30T15:00:00Z"),
  });
  const session = await accounts.insertWriteSession({ operatorId: op.id, expiresAt: new Date(Date.now() + OPS_SESSION_MAX_AGE_SECONDS * 1000) });
  writeCookie = (mintWriteSession({ sessionId: session.id, expiresAt: new Date(session.expiresAt) }) as { value: string }).value;
  installOpsAccounts(accounts);
});

afterEach(() => {
  installOpsAccounts(null);
  shared.cookie = undefined;
  if (savedToken === undefined) delete process.env.OPS_TOKEN;
  else process.env.OPS_TOKEN = savedToken;
  if (savedSecret === undefined) delete process.env.OPS_SESSION_SIGNING_SECRET;
  else process.env.OPS_SESSION_SIGNING_SECRET = savedSecret;
});

async function render(result?: string): Promise<string> {
  const element = await OpsAccountPage({ searchParams: Promise.resolve(result === undefined ? {} : { result }) });
  return renderToStaticMarkup(element).replaceAll("&#x27;", "'");
}

describe("/ops/account", () => {
  it("a write session sees its name, email, and a password form posting to /ops/account/act with its token", async () => {
    shared.cookie = writeCookie;
    const html = await render();
    expect(html).toContain("Dana Ops");
    expect(html).toContain("dana@example.com");
    expect(html).toContain('action="/ops/account/act"');
    expect(html).toContain(`name="csrf" value="${opsCsrfToken(writeCookie)}"`);
    for (const name of ["current", "password", "confirm"]) expect(html).toContain(`name="${name}"`);
    expect(html.toLowerCase()).toContain('autocomplete="new-password"');
    expect(html).toContain("15");
    // Never a value echoed into a password field.
    expect(html).not.toMatch(/type="password"[^>]*value=/);
  });

  it("shows the outcome line for each known result and nothing for an unknown one", async () => {
    shared.cookie = writeCookie;
    for (const [code, text] of Object.entries(ACCOUNT_RESULT_TEXT)) {
      expect(await render(code), code).toContain(text);
    }
    const html = await render("<script>");
    expect(html).not.toContain("<script>");
    expect(html).not.toContain('role="status"');
  });

  it("a read-only session sees no form", async () => {
    const s = mintOperatorSession({ env: { OPS_TOKEN: TOKEN } });
    shared.cookie = (s as { value: string }).value;
    const html = await render();
    expect(html).not.toContain("<form");
    expect(html).toContain("shared read-only key");
  });

  it("404s without a session", async () => {
    await expect(render()).rejects.toThrow("NEXT_NOT_FOUND");
  });
});
