import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { EmailMessage } from "@/lib/providers/email";
import { emptySubscription, saveSubscription, subscriptionSlugsByOwnerEmail } from "@/app/_lib/billing/store";
import { saveProspect } from "@/app/_lib/sites/store";
import { useStoreBackend } from "@/app/_lib/testing/store-backend";
import { BusinessFacts } from "@/lib/schemas/site";
import {
  ACCOUNT_LINKS_PER_EMAIL_PER_DAY,
  ACCOUNT_LINKS_PER_EMAIL_PER_HOUR,
  ACCOUNT_LINKS_PER_IP_PER_HOUR,
  requestAccountLinks,
  type AccountLinkOptions,
} from "./account-link";
import { accountLinkReplyLine } from "./copy";
import type { MagicLinkUseStore } from "./magic-link-use";
import { magicLinkWorksOnceLine } from "./notices";
import { GET as verify } from "@/app/control/account/verify/route";

const FIXTURE = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");
const ORIGIN = "http://localhost:3000";
const OWNER = "owner@example.com";

let dir: string;
let sends: EmailMessage[];
let throttleKeys: Set<string>;

useStoreBackend();

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "northlight-account-link-"));
  process.env.NORTHLIGHT_PROSPECTS_DIR = join(dir, "prospects");
  process.env.NORTHLIGHT_SITES_DIR = join(dir, "sites");
  process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR = join(dir, "subscriptions");
  process.env.NORTHLIGHT_ACCOUNTS_DIR = join(dir, "accounts");
  process.env.NORTHLIGHT_SESSIONS_DIR = join(dir, "accounts", "sessions");
  process.env.ACCOUNT_MAGIC_LINK_SECRET = "a".repeat(32);
  sends = [];
  throttleKeys = new Set();

  const facts = BusinessFacts.parse(JSON.parse(readFileSync(join(FIXTURE, "facts.json"), "utf8")) as unknown);
  for (const slug of ["vandenberg-roofing", "second-roofing", "third-roofing"]) await saveProspect({ slug, facts });
  await own("vandenberg-roofing", OWNER);
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  delete process.env.NORTHLIGHT_PROSPECTS_DIR;
  delete process.env.NORTHLIGHT_SITES_DIR;
  delete process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR;
  delete process.env.NORTHLIGHT_ACCOUNTS_DIR;
  delete process.env.NORTHLIGHT_SESSIONS_DIR;
  delete process.env.ACCOUNT_MAGIC_LINK_SECRET;
});

async function own(slug: string, email: string | null) {
  await saveSubscription({ ...emptySubscription(slug), state: "claimed", ownerEmail: email, claimedAt: "2026-10-01T00:00:00.000Z" });
}

const throttleStore: MagicLinkUseStore = {
  consume: async (hash) => {
    if (throttleKeys.has(hash)) return false;
    throttleKeys.add(hash);
    return true;
  },
};

const sender = { send: async (message: EmailMessage) => void sends.push(message) };

function ask(email: string, opts: Partial<AccountLinkOptions> = {}) {
  return requestAccountLinks(email, {
    origin: ORIGIN,
    client: "203.0.113.7",
    sender,
    throttleStore,
    // The sale hold (PB1) open: these prospects have no built site, which the real hold refuses.
    saleHold: async () => ({ held: false }),
    ...opts,
  });
}

describe("subscriptionSlugsByOwnerEmail", () => {
  it("finds every site the normalized address owns, sorted, and nothing for an unowned or blank address", async () => {
    await own("third-roofing", OWNER);
    await own("second-roofing", "someone@else.test");
    expect(await subscriptionSlugsByOwnerEmail("  Owner@Example.COM ")).toEqual(["third-roofing", "vandenberg-roofing"]);
    expect(await subscriptionSlugsByOwnerEmail("nobody@example.com")).toEqual([]);
    expect(await subscriptionSlugsByOwnerEmail("  ")).toEqual([]);
  });
});

describe("requestAccountLinks (issue #85)", () => {
  it("an owned site: one approved magic_link to the owner, for that site", async () => {
    const outcome = await ask(" Owner@Example.com ");
    expect(outcome).toEqual({ kind: "done", sent: ["vandenberg-roofing"] });
    expect(sends).toHaveLength(1);
    const message = sends[0]!;
    expect(message.to).toBe(OWNER);
    expect(message.template).toBe("magic_link");
    if (message.template !== "magic_link") throw new Error("unreachable");
    expect(message.data.linkUrl.startsWith(`${ORIGIN}/account/verify?token=`)).toBe(true);
    expect(message.data.text).toContain(magicLinkWorksOnceLine());
  });

  it("an unknown address: nothing sent", async () => {
    expect(await ask("nobody@example.com")).toEqual({ kind: "done", sent: [] });
    expect(sends).toHaveLength(0);
  });

  it("several owned sites: one link each", async () => {
    await own("second-roofing", OWNER);
    await own("third-roofing", OWNER);
    const outcome = await ask(OWNER);
    expect(outcome.sent).toEqual(["second-roofing", "third-roofing", "vandenberg-roofing"]);
    expect(sends.map((m) => m.to)).toEqual([OWNER, OWNER, OWNER]);
    expect(new Set(sends.map((m) => (m.template === "magic_link" ? m.data.linkUrl : ""))).size).toBe(3);
  });

  it("a sample and a held site are skipped; the rest still send", async () => {
    await own("second-roofing", OWNER);
    const outcome = await ask(OWNER, {
      ownedSlugs: async () => ["tessaloma-plumbing", "second-roofing", "vandenberg-roofing"],
      saleHold: async (slug) => (slug === "second-roofing" ? { held: true, why: "pack_held" } : { held: false }),
    });
    expect(outcome.sent).toEqual(["vandenberg-roofing"]);
    expect(sends).toHaveLength(1);
  });

  it("a site whose owner is someone else now is never sent, whatever the lookup said", async () => {
    await own("second-roofing", "someone@else.test");
    const outcome = await ask(OWNER, { ownedSlugs: async () => ["second-roofing"] });
    expect(outcome.sent).toEqual([]);
    expect(sends).toHaveLength(0);
  });

  it(`throttled per address: ${ACCOUNT_LINKS_PER_EMAIL_PER_HOUR} an hour, then nothing sent`, async () => {
    for (let i = 0; i < ACCOUNT_LINKS_PER_EMAIL_PER_HOUR; i += 1) expect((await ask(OWNER, { client: `198.51.100.${i}` })).kind).toBe("done");
    expect(await ask(OWNER, { client: "198.51.100.99" })).toEqual({ kind: "rate_limited", sent: [] });
    expect(sends).toHaveLength(ACCOUNT_LINKS_PER_EMAIL_PER_HOUR);
    // Another address from the same place is its own budget.
    expect((await ask("other@example.com", { client: "198.51.100.98" })).kind).toBe("done");
  });

  it(`throttled per client address: ${ACCOUNT_LINKS_PER_IP_PER_HOUR} an hour, made-up addresses included, then nothing sent`, async () => {
    for (let i = 0; i < ACCOUNT_LINKS_PER_IP_PER_HOUR; i += 1) await ask(`made-up-${i}@example.com`);
    expect(await ask(OWNER)).toEqual({ kind: "rate_limited", sent: [] });
    expect(sends).toHaveLength(0);
    expect((await ask(OWNER, { client: "203.0.113.8" })).sent).toEqual(["vandenberg-roofing"]);
  });

  it(`capped per address per day: ${ACCOUNT_LINKS_PER_EMAIL_PER_DAY}, then nothing sent, whatever the hour`, async () => {
    // Inside one day window (UTC), each request in its own hour.
    const day = Date.UTC(2026, 9, 28);
    for (let i = 0; i < ACCOUNT_LINKS_PER_EMAIL_PER_DAY; i += 1) {
      expect((await ask(OWNER, { client: `198.51.100.${i}`, now: new Date(day + i * 3_600_000) })).kind).toBe("done");
    }
    const seventh = await ask(OWNER, { client: "198.51.100.99", now: new Date(day + 10 * 3_600_000) });
    expect(seventh).toEqual({ kind: "rate_limited", sent: [] });
    expect(sends).toHaveLength(ACCOUNT_LINKS_PER_EMAIL_PER_DAY);
  });

  it("walkthrough: the link sent signs the owner in once; a second click is refused and signs nobody in", async () => {
    await ask(OWNER);
    const message = sends[0]!;
    if (message.template !== "magic_link") throw new Error("unreachable");
    const click = () => verify(new NextRequest(message.data.linkUrl));
    const first = await click();
    expect(first.headers.get("location")).toBe(`${ORIGIN}/account`);
    expect(first.headers.get("set-cookie")).toBeTruthy();
    const second = await click();
    expect(second.headers.get("location")).toBe(`${ORIGIN}/account?error=used`);
    expect(second.headers.get("set-cookie")).toBeNull();
  });

  it("no sender in this deployment: nothing sent", async () => {
    expect(await ask(OWNER, { sender: null })).toEqual({ kind: "email_unavailable", sent: [] });
  });

  it("not an address: nothing looked up or sent", async () => {
    let looked = false;
    const ownedSlugs = async () => {
      looked = true;
      return ["vandenberg-roofing"];
    };
    expect(await ask("not-an-email", { ownedSlugs })).toEqual({ kind: "invalid_email", sent: [] });
    expect(await ask(`${"a".repeat(250)}@example.com`, { ownedSlugs })).toEqual({ kind: "invalid_email", sent: [] });
    expect(looked).toBe(false);
    expect(sends).toHaveLength(0);
  });

  it("one site's failed send does not stop the next", async () => {
    await own("second-roofing", OWNER);
    let calls = 0;
    const flaky = {
      send: async (message: EmailMessage) => {
        calls += 1;
        if (calls === 1) throw new Error("smtp down");
        sends.push(message);
      },
    };
    expect((await ask(OWNER, { sender: flaky })).sent).toEqual(["vandenberg-roofing"]);
  });
});

describe("accountLinkReplyLine", () => {
  it("is one reply that names no site, with the email's own works-once sentence", () => {
    expect(accountLinkReplyLine()).toBe(
      "If that email owns a CustomerReady site, a sign-in link is on its way. It works once and expires in 15 minutes.",
    );
  });
});
