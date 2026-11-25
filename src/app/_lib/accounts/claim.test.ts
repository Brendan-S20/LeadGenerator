import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { supportReplyToOf } from "@/lib/providers/email/support-inbox";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setProviders } from "@/lib/providers";
import { fakeBillingProvider } from "@/lib/providers/billing";
import { fakeTransactionalEmailProvider } from "@/lib/providers/email";
import { loadSubscription, saveSubscription } from "@/app/_lib/billing/store";
import { saveProspect } from "@/app/_lib/sites/store";
import { useStoreBackend } from "@/app/_lib/testing/store-backend";
import { BusinessFacts } from "@/lib/schemas/site";
import { mintPreviewToken } from "@/app/_lib/preview-token";
import { findAccountByEmail, getOrCreateAccount } from "./store";
import { MAGIC_LINKS_PER_EMAIL_PER_HOUR, MAGIC_LINKS_PER_SLUG_PER_HOUR, requestMagicLink } from "./claim";
import { composeMagicLinkEmail, magicLinkWorksOnceLine } from "./notices";

const FIXTURE = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");
const ENV: Record<string, string> = { ACCOUNT_MAGIC_LINK_SECRET: "a".repeat(32), PREVIEW_SHARE_SECRET: "p".repeat(40) };

let dir: string;
let token: string;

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
  process.env.PREVIEW_SHARE_SECRET = ENV.PREVIEW_SHARE_SECRET;

  setProviders({
    models: null as never,
    places: null as never,
    gbp: null as never,
    domains: null as never,
    // A registry email slot the claim flow must never use (M2): it sends
    // through `customerEmailSender`, handed in below as `sender`.
    email: { kind: "transactional", send: async () => { throw new Error("the registry email slot was used"); } },
    outbound: null as never,
    billing: fakeBillingProvider(),
  });

  const facts = BusinessFacts.parse(JSON.parse(readFileSync(join(FIXTURE, "facts.json"), "utf8")) as unknown);
  await saveProspect({ slug: "vandenberg-roofing", facts });
  await saveProspect({ slug: "second-roofing", facts });
  token = await mintPreviewToken("vandenberg-roofing");
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  delete process.env.NORTHLIGHT_PROSPECTS_DIR;
  delete process.env.NORTHLIGHT_SITES_DIR;
  delete process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR;
  delete process.env.NORTHLIGHT_ACCOUNTS_DIR;
  delete process.env.ACCOUNT_MAGIC_LINK_SECRET;
  delete process.env.PREVIEW_SHARE_SECRET;
});

function outboxFiles(): string[] {
  try {
    return readdirSync(join(dir, "outbox"));
  } catch {
    return [];
  }
}

const ORIGIN = "http://localhost:3000";

/** The outbox fake, as `customerEmailSender` returns it in files mode, passed explicitly so both backends run the same flow. */
function sender() {
  return fakeTransactionalEmailProvider({ outbox: { dir: join(dir, "outbox") } });
}

/** The sale hold (PB1) open: these prospects have no built site, which the real hold refuses; PB1 has its own cases below. */
const open = async () => ({ held: false }) as const;

function ask(slug: string, email: string, previewToken: string | null = token) {
  return requestMagicLink(slug, email, { origin: ORIGIN, previewToken, sender: sender(), saleHold: open });
}

describe("requestMagicLink: PB1, the sale hold", () => {
  it("a held tenant (professional_b2b) gets the gate's one refusal, and nothing is sent or written", async () => {
    const held = async () => ({ held: true, why: "pack_held" }) as const;
    const result = await requestMagicLink("vandenberg-roofing", "owner@example.com", { origin: ORIGIN, previewToken: token, sender: sender(), saleHold: held });
    expect(result).toEqual({ ok: false, reason: "unknown_slug" });
    expect(outboxFiles()).toHaveLength(0);
    expect(await findAccountByEmail("owner@example.com")).toBeNull();
    expect((await loadSubscription("vandenberg-roofing")).state).toBe("none");
  });

  it("by default the hold reads the served site: with none built, the pack cannot be shown, so it refuses", async () => {
    const result = await requestMagicLink("vandenberg-roofing", "owner@example.com", { origin: ORIGIN, previewToken: token, sender: sender() });
    expect(result).toEqual({ ok: false, reason: "unknown_slug" });
    expect(outboxFiles()).toHaveLength(0);
  });

  it("the hold is not consulted behind a bad token", async () => {
    let asked = 0;
    const counted = async () => {
      asked += 1;
      return { held: false } as const;
    };
    await requestMagicLink("vandenberg-roofing", "owner@example.com", { origin: ORIGIN, previewToken: null, sender: sender(), saleHold: counted });
    expect(asked).toBe(0);
  });
});

describe("requestMagicLink: the share token gate (security review H1)", () => {
  it("answers one refusal for an unknown slug, no token, a bad token, an expired token and another slug's token, and does nothing", async () => {
    const expired = await mintPreviewToken("vandenberg-roofing", { now: new Date(Date.now() - 40 * 24 * 3600 * 1000) });
    const otherSlug = await mintPreviewToken("second-roofing");
    const ghost = await mintPreviewToken("ghost-slug");
    const results = [
      await ask("ghost-slug", "owner@example.com", ghost),
      await ask("vandenberg-roofing", "owner@example.com", null),
      await ask("vandenberg-roofing", "owner@example.com", ""),
      await ask("vandenberg-roofing", "owner@example.com", token.slice(0, -2) + "zz"),
      await ask("vandenberg-roofing", "owner@example.com", expired),
      await ask("vandenberg-roofing", "owner@example.com", otherSlug),
      // An invalid email behind a bad token is still the gate's refusal, not a validation message.
      await ask("vandenberg-roofing", "not-an-email", null),
    ];
    for (const result of results) expect(result).toEqual({ ok: false, reason: "unknown_slug" });
    expect(await findAccountByEmail("owner@example.com")).toBeNull();
    expect((await loadSubscription("vandenberg-roofing")).state).toBe("none");
    expect(outboxFiles()).toHaveLength(0);
  });

  it("refuses a malformed email behind a valid token", async () => {
    expect(await ask("vandenberg-roofing", "not-an-email")).toEqual({ ok: false, reason: "invalid_email" });
    expect(await ask("vandenberg-roofing", `${"a".repeat(250)}@example.com`)).toEqual({ ok: false, reason: "invalid_email" });
  });
});

describe("requestMagicLink: mails a link and persists nothing about the claimant (H1)", () => {
  it("mails the approved link, and leaves the owner, the account and the state untouched", async () => {
    const result = await ask("vandenberg-roofing", "Owner@Example.com");
    expect(result).toEqual({ ok: true, email: "owner@example.com" });

    // The owner is written by /account/verify, never by the form.
    const subscription = await loadSubscription("vandenberg-roofing");
    expect(subscription.state).toBe("none");
    expect(subscription.ownerEmail).toBeNull();
    expect(subscription.accountId).toBeNull();
    expect(subscription.claimedAt).toBeNull();
    expect(await findAccountByEmail("owner@example.com")).toBeNull();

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
    // Issue #83: the sign-in email names the support inbox as its reply-to.
    expect(sent.replyTo).toBe(supportReplyToOf());
  });

  it("a stranger's address typed first does not lock the owner out: the owner's own request still mails", async () => {
    expect((await ask("vandenberg-roofing", "stranger@example.com")).ok).toBe(true);
    expect(await ask("vandenberg-roofing", "owner@example.com")).toEqual({ ok: true, email: "owner@example.com" });
    expect(outboxFiles()).toHaveLength(2);
  });

  it("refuses a different email once the slug has an owner (set by verify): no account takeover", async () => {
    const record = await loadSubscription("vandenberg-roofing");
    const account = await getOrCreateAccount("owner@example.com");
    await saveSubscription({ ...record, state: "claimed", ownerEmail: "owner@example.com", accountId: account.id, claimedAt: new Date().toISOString() }, undefined, record);
    expect(await ask("vandenberg-roofing", "someone-else@example.com")).toEqual({ ok: false, reason: "email_mismatch" });
    expect(await ask("vandenberg-roofing", "owner@example.com")).toEqual({ ok: true, email: "owner@example.com" });
    expect((await loadSubscription("vandenberg-roofing")).ownerEmail).toBe("owner@example.com");
  });

  it("refuses by name when this deployment has no sender, and writes nothing (M2)", async () => {
    const result = await requestMagicLink("vandenberg-roofing", "owner@example.com", { origin: ORIGIN, saleHold: open, previewToken: token, sender: null });
    expect(result).toEqual({ ok: false, reason: "email_unavailable" });
    expect(outboxFiles()).toHaveLength(0);
  });
});

describe("requestMagicLink: throttled per slug and per email (H1)", () => {
  it(`allows ${MAGIC_LINKS_PER_SLUG_PER_HOUR} links per slug per hour, then refuses rate_limited`, async () => {
    const now = new Date("2026-09-28T10:05:00Z");
    for (let i = 0; i < MAGIC_LINKS_PER_SLUG_PER_HOUR; i += 1) {
      const r = await requestMagicLink("vandenberg-roofing", `owner${i}@example.com`, { origin: ORIGIN, saleHold: open, previewToken: token, sender: sender(), now: new Date(now.getTime() + i) });
      expect(r.ok).toBe(true);
    }
    const over = await requestMagicLink("vandenberg-roofing", "late@example.com", { origin: ORIGIN, saleHold: open, previewToken: await mintPreviewToken("vandenberg-roofing", { now }), sender: sender(), now });
    // 10:05 in an hourly window: it turns over at 11:00, 55 minutes on.
    expect(over).toEqual({ ok: false, reason: "rate_limited", retryAfterSeconds: 55 * 60 });
    expect(outboxFiles()).toHaveLength(MAGIC_LINKS_PER_SLUG_PER_HOUR);
    // The next hour's window opens again.
    const later = new Date("2026-09-28T11:00:01Z");
    const next = await requestMagicLink("vandenberg-roofing", "late@example.com", { origin: ORIGIN, saleHold: open, previewToken: await mintPreviewToken("vandenberg-roofing", { now: later }), sender: sender(), now: later });
    expect(next.ok).toBe(true);
  });

  it(`allows ${MAGIC_LINKS_PER_EMAIL_PER_HOUR} links per address per hour across slugs`, async () => {
    const now = new Date("2026-09-28T10:05:00Z");
    const second = await mintPreviewToken("second-roofing", { now });
    const first = await mintPreviewToken("vandenberg-roofing", { now });
    const plan = [first, first, first, second, second].slice(0, MAGIC_LINKS_PER_EMAIL_PER_HOUR);
    for (const [i, k] of plan.entries()) {
      const slug = k === first ? "vandenberg-roofing" : "second-roofing";
      expect((await requestMagicLink(slug, "inbox@example.com", { origin: ORIGIN, saleHold: open, previewToken: k, sender: sender(), now: new Date(now.getTime() + i) })).ok).toBe(true);
    }
    const over = await requestMagicLink("second-roofing", "inbox@example.com", { origin: ORIGIN, saleHold: open, previewToken: second, sender: sender(), now });
    expect(over).toEqual({ ok: false, reason: "rate_limited", retryAfterSeconds: 55 * 60 });
  });
});
