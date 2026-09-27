import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setProviders } from "@/lib/providers";
import { fakeBillingProvider } from "@/lib/providers/billing";
import { fakeTransactionalEmailProvider } from "@/lib/providers/email";
import { loadSubscription } from "@/app/_lib/billing/store";
import { saveProspect } from "@/app/_lib/sites/store";
import { useStoreBackend } from "@/app/_lib/testing/store-backend";
import { BusinessFacts } from "@/lib/schemas/site";
import { findAccountByEmail } from "./store";
import { requestMagicLink } from "./claim";
import { composeMagicLinkEmail, magicLinkWorksOnceLine } from "./notices";

const FIXTURE = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");
const ENV: Record<string, string> = { ACCOUNT_MAGIC_LINK_SECRET: "a".repeat(32) };

let dir: string;

// Either backend, per DATA_BACKEND for the run: a fresh fake Db per test in
// postgres mode (ADR-0017). Registered before this file's own hooks so the
// fake is in place when the prospect is seeded below.
useStoreBackend();

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "northlight-claim-"));
  process.env.NORTHLIGHT_PROSPECTS_DIR = join(dir, "prospects");
  process.env.NORTHLIGHT_SITES_DIR = join(dir, "sites");
  process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR = join(dir, "subscriptions");
  process.env.NORTHLIGHT_ACCOUNTS_DIR = join(dir, "accounts");
  process.env.ACCOUNT_MAGIC_LINK_SECRET = ENV.ACCOUNT_MAGIC_LINK_SECRET;

  setProviders({
    models: null as never,
    places: null as never,
    gbp: null as never,
    domains: null as never,
    email: fakeTransactionalEmailProvider({ outbox: { dir: join(dir, "outbox") } }),
    outbound: null as never,
    billing: fakeBillingProvider(),
  });

  const facts = BusinessFacts.parse(JSON.parse(readFileSync(join(FIXTURE, "facts.json"), "utf8")) as unknown);
  await saveProspect({ slug: "vandenberg-roofing", facts });
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  delete process.env.NORTHLIGHT_PROSPECTS_DIR;
  delete process.env.NORTHLIGHT_SITES_DIR;
  delete process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR;
  delete process.env.NORTHLIGHT_ACCOUNTS_DIR;
  delete process.env.ACCOUNT_MAGIC_LINK_SECRET;
});

function outboxFiles(): string[] {
  try {
    return readdirSync(join(dir, "outbox"));
  } catch {
    return [];
  }
}

describe("requestMagicLink", () => {
  it("refuses an unknown slug without creating an account or a subscription record", async () => {
    const result = await requestMagicLink("ghost-slug", "owner@example.com", { origin: "http://localhost:3000" });
    expect(result).toEqual({ ok: false, reason: "unknown_slug" });
    expect(await findAccountByEmail("owner@example.com")).toBeNull();
    expect(outboxFiles()).toHaveLength(0);
  });

  it("refuses a malformed email", async () => {
    const result = await requestMagicLink("vandenberg-roofing", "not-an-email", { origin: "http://localhost:3000" });
    expect(result).toEqual({ ok: false, reason: "invalid_email" });
  });

  it("claims an unclaimed slug: creates the account, moves the subscription to claimed, and mails the link", async () => {
    const result = await requestMagicLink("vandenberg-roofing", "Owner@Example.com", {
      origin: "http://localhost:3000",
    });
    expect(result).toEqual({ ok: true, email: "owner@example.com" });

    const subscription = await loadSubscription("vandenberg-roofing");
    expect(subscription.state).toBe("claimed");
    expect(subscription.ownerEmail).toBe("owner@example.com");
    expect(subscription.accountId).not.toBeNull();
    expect(subscription.claimedAt).not.toBeNull();

    const account = await findAccountByEmail("owner@example.com");
    expect(account).not.toBeNull();

    const files = outboxFiles();
    expect(files).toHaveLength(1);
    const sent = JSON.parse(readFileSync(join(dir, "outbox", files[0]!), "utf8"));
    expect(sent.template).toBe("magic_link");
    expect(sent.to).toBe("owner@example.com");
    expect(sent.data.linkUrl).toContain("http://localhost:3000/account/verify?token=");
    expect(sent.marker).toBe("TEST");
    // The approved magic_link wording, version 2 (INV-28 ruling 2026-09-27,
    // sprint gg, item 4), the business name from the prospect's facts, the
    // link inside the body, and the works-once sentence the claim page says.
    expect(sent.data.subject).toBe("Your CustomerReady sign-in link");
    expect(sent.data.text).toBe(
      composeMagicLinkEmail({ businessName: sent.data.businessName, linkUrl: sent.data.linkUrl }).text,
    );
    expect(sent.data.text).toContain(`Tap this link to sign in to ${sent.data.businessName}'s CustomerReady account:`);
    expect(sent.data.text).toContain(sent.data.linkUrl);
    expect(sent.data.text).toContain(magicLinkWorksOnceLine());
    expect(sent.replyTo).toBeNull();
  });

  it("re-requesting for the same owner email mails a fresh link without changing state", async () => {
    await requestMagicLink("vandenberg-roofing", "owner@example.com", { origin: "http://localhost:3000" });
    const second = await requestMagicLink("vandenberg-roofing", "owner@example.com", { origin: "http://localhost:3000" });
    expect(second.ok).toBe(true);

    const subscription = await loadSubscription("vandenberg-roofing");
    expect(subscription.state).toBe("claimed");
    expect(outboxFiles()).toHaveLength(2);
  });

  it("refuses a different email once a slug is claimed: no account takeover", async () => {
    await requestMagicLink("vandenberg-roofing", "owner@example.com", { origin: "http://localhost:3000" });
    const attempt = await requestMagicLink("vandenberg-roofing", "someone-else@example.com", {
      origin: "http://localhost:3000",
    });
    expect(attempt).toEqual({ ok: false, reason: "email_mismatch" });

    const subscription = await loadSubscription("vandenberg-roofing");
    expect(subscription.ownerEmail).toBe("owner@example.com");
  });
});
