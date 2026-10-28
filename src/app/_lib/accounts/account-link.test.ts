import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { EmailMessage } from "@/lib/providers/email";
import { emptySubscription, saveSubscription, subscriptionsByOwnerEmail } from "@/app/_lib/billing/store";
import { ensureTenant, useStoreBackend } from "@/app/_lib/testing/store-backend";
import {
  ACCOUNT_LINKS_PER_EMAIL_PER_DAY,
  ACCOUNT_LINKS_PER_EMAIL_PER_HOUR,
  ACCOUNT_LINKS_PER_IP_PER_HOUR,
  requestAccountLinks,
  type RequestAccountLinksOptions,
} from "./account-link";
import { accountLinkSentLine } from "./copy";
import type { MagicLinkUseStore } from "./magic-link-use";
import { verifyMagicLinkToken } from "./magic-link";

/**
 * Issue #85: the signed-out /account form's work. Every outcome below is
 * invisible to the person asking (the action answers one line and runs this
 * after the response), so each case checks what was sent and nothing else.
 */

const ORIGIN = "http://localhost:3000";
const OWNER = "owner@example.com";

useStoreBackend();

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "customerready-account-link-"));
  process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR = join(dir, "subscriptions");
  process.env.ACCOUNT_MAGIC_LINK_SECRET = "a".repeat(32);
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  delete process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR;
  delete process.env.ACCOUNT_MAGIC_LINK_SECRET;
});

/** An in-memory throttle store: insert-if-absent, like both real ones. */
function memoryStore(): MagicLinkUseStore {
  const seen = new Set<string>();
  return {
    consume: async (hash) => {
      if (seen.has(hash)) return false;
      seen.add(hash);
      return true;
    },
  };
}

function harness(owned: Record<string, string[]>, extra: Partial<RequestAccountLinksOptions> = {}) {
  const sent: EmailMessage[] = [];
  const opts: RequestAccountLinksOptions = {
    origin: ORIGIN,
    ip: "203.0.113.7",
    sender: { send: async (m: EmailMessage) => void sent.push(m) },
    throttleStore: memoryStore(),
    ownedSlugs: async (email) => owned[email] ?? [],
    facts: async (slug) => ({ displayName: `Business ${slug}` }),
    saleHold: async () => ({ held: false }),
    ...extra,
  };
  return { sent, opts, ask: (email: string, more: Partial<RequestAccountLinksOptions> = {}) => requestAccountLinks(email, { ...opts, ...more }) };
}

async function slugOfLink(message: EmailMessage): Promise<string> {
  if (message.template !== "magic_link") throw new Error("not a magic link");
  const token = new URL(message.data.linkUrl).searchParams.get("token") ?? "";
  const verdict = await verifyMagicLinkToken(token);
  if (!verdict.ok) throw new Error(`link did not verify: ${verdict.reason}`);
  return verdict.slug;
}

describe("requestAccountLinks", () => {
  it("an owned site: one approved magic_link to the stored address, for that site's slug", async () => {
    const h = harness({ [OWNER]: ["vandenberg-roofing"] });
    expect(await h.ask("  Owner@Example.COM ")).toEqual(["vandenberg-roofing"]);
    expect(h.sent).toHaveLength(1);
    const [message] = h.sent;
    expect(message?.to).toBe(OWNER);
    expect(message?.template).toBe("magic_link");
    if (message?.template !== "magic_link") throw new Error("unreachable");
    expect(message.data.linkUrl.startsWith(`${ORIGIN}/account/verify?token=`)).toBe(true);
    expect(message.data.businessName).toBe("Business vandenberg-roofing");
    expect(await slugOfLink(message)).toBe("vandenberg-roofing");
  });

  it("an address that owns nothing: no send", async () => {
    const h = harness({ [OWNER]: ["vandenberg-roofing"] });
    expect(await h.ask("stranger@example.com")).toEqual([]);
    expect(h.sent).toHaveLength(0);
  });

  it("several owned sites: one link each, each for its own slug", async () => {
    const h = harness({ [OWNER]: ["a-roofing", "b-plumbing", "c-hvac"] });
    expect(await h.ask(OWNER)).toEqual(["a-roofing", "b-plumbing", "c-hvac"]);
    expect(await Promise.all(h.sent.map(slugOfLink))).toEqual(["a-roofing", "b-plumbing", "c-hvac"]);
    expect(h.sent.every((m) => m.to === OWNER)).toBe(true);
  });

  it("a sample and a held site are skipped; the owner's other site still gets its link", async () => {
    const h = harness(
      { [OWNER]: ["tallypine-bookkeeping", "held-firm", "vandenberg-roofing"] },
      { saleHold: async (slug) => (slug === "held-firm" ? { held: true, why: "pack_held" } : { held: false }) },
    );
    expect(await h.ask(OWNER)).toEqual(["vandenberg-roofing"]);
    expect(h.sent.map((m) => m.to)).toEqual([OWNER]);
  });

  it("a site with no confirmed business name is skipped", async () => {
    const h = harness({ [OWNER]: ["vandenberg-roofing"] }, { facts: async () => null });
    expect(await h.ask(OWNER)).toEqual([]);
    expect(h.sent).toHaveLength(0);
  });

  it(`per address: ${ACCOUNT_LINKS_PER_EMAIL_PER_HOUR} requests an hour, then nothing is sent`, async () => {
    const h = harness({ [OWNER]: ["vandenberg-roofing"] });
    for (let i = 0; i < ACCOUNT_LINKS_PER_EMAIL_PER_HOUR; i += 1) {
      expect(await h.ask(OWNER, { ip: `198.51.100.${i}` })).toEqual(["vandenberg-roofing"]);
    }
    expect(await h.ask(OWNER, { ip: "198.51.100.99" })).toEqual([]);
    expect(h.sent).toHaveLength(ACCOUNT_LINKS_PER_EMAIL_PER_HOUR);
  });

  it(`per address: ${ACCOUNT_LINKS_PER_EMAIL_PER_DAY} requests a day, across hours, then nothing is sent`, async () => {
    const h = harness({ [OWNER]: ["vandenberg-roofing"] });
    const start = Date.UTC(2026, 9, 27, 0, 30);
    for (let i = 0; i < ACCOUNT_LINKS_PER_EMAIL_PER_DAY; i += 1) {
      expect(await h.ask(OWNER, { now: new Date(start + i * 3600_000), ip: `198.51.100.${i}` })).toEqual(["vandenberg-roofing"]);
    }
    expect(await h.ask(OWNER, { now: new Date(start + 5 * 3600_000), ip: "198.51.100.99" })).toEqual([]);
    expect(h.sent).toHaveLength(ACCOUNT_LINKS_PER_EMAIL_PER_DAY);
  });

  it("a record flagged sample under a slug that is not a sample's is refused (SG1 by flag)", async () => {
    const h = harness({ [OWNER]: ["flagged-roofing", "vandenberg-roofing"] }, {
      facts: async (slug) => ({ displayName: `Business ${slug}`, sample: slug === "flagged-roofing" }),
    });
    expect(await h.ask(OWNER)).toEqual(["vandenberg-roofing"]);
  });

  it(`per client: ${ACCOUNT_LINKS_PER_IP_PER_HOUR} requests an hour from one address, valid or not, then nothing is sent`, async () => {
    const h = harness({ [OWNER]: ["vandenberg-roofing"] });
    for (let i = 0; i < ACCOUNT_LINKS_PER_IP_PER_HOUR; i += 1) expect(await h.ask(i % 2 === 0 ? `guess${i}@example.com` : "not an email")).toEqual([]);
    expect(await h.ask(OWNER)).toEqual([]);
    expect(h.sent).toHaveLength(0);
  });

  it("a throttle with no store fails closed: nothing is sent", async () => {
    const h = harness({ [OWNER]: ["vandenberg-roofing"] }, { throttleStore: null });
    expect(await h.ask(OWNER)).toEqual([]);
    expect(h.sent).toHaveLength(0);
  });

  it("no sender in this deployment: nothing is sent, nothing throws", async () => {
    let looked = false;
    const h = harness({}, { sender: null, ownedSlugs: async () => ((looked = true), ["vandenberg-roofing"]) });
    expect(await h.ask(OWNER)).toEqual([]);
    expect(looked).toBe(false);
  });

  it("an invalid or overlong address: no lookup and no send", async () => {
    let looked = 0;
    const h = harness({}, { ownedSlugs: async () => ((looked += 1), ["vandenberg-roofing"]) });
    for (const bad of ["", "nope", "a@b", `${"x".repeat(250)}@example.com`]) expect(await h.ask(bad)).toEqual([]);
    expect(looked).toBe(0);
    expect(h.sent).toHaveLength(0);
  });

  it("one failed send does not stop the owner's other links", async () => {
    const sent: string[] = [];
    const h = harness(
      { [OWNER]: ["a-roofing", "b-plumbing"] },
      {
        sender: {
          send: async (m) => {
            if (m.template === "magic_link" && m.data.businessName === "Business a-roofing") throw new Error("smtp down");
            sent.push(m.to);
          },
        },
      },
    );
    expect(await h.ask(OWNER)).toEqual(["b-plumbing"]);
    expect(sent).toEqual([OWNER]);
  });

  it("the one reply names neither the address nor a count, and carries the link's 15 minutes", () => {
    expect(accountLinkSentLine()).toBe("If that email owns a CustomerReady site, a sign-in link is on its way. It works once, for 15 minutes.");
  });
});

describe("subscriptionsByOwnerEmail", () => {
  async function seed(slug: string, ownerEmail: string | null) {
    await ensureTenant(slug);
    await saveSubscription({ ...emptySubscription(slug), state: ownerEmail ? "claimed" : "none", ownerEmail });
  }

  it("every site the address owns, sorted, compared without case; never another owner's or an unclaimed one", async () => {
    await seed("b-plumbing", OWNER);
    await seed("a-roofing", OWNER);
    await seed("other-hvac", "someone@else.test");
    await seed("unclaimed-roofing", null);
    expect(await subscriptionsByOwnerEmail(" OWNER@example.com")).toEqual(["a-roofing", "b-plumbing"]);
    expect(await subscriptionsByOwnerEmail("nobody@example.com")).toEqual([]);
    expect(await subscriptionsByOwnerEmail("")).toEqual([]);
  });
});
