import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { EmailMessage } from "@/lib/providers/email";
import { emptySubscription, subscriptionSlugsOwnedBy, overwriteSubscription } from "@/app/_lib/billing/store";
import { saveProspect } from "@/app/_lib/sites/store";
import { useStoreBackend } from "@/app/_lib/testing/store-backend";
import { BusinessFacts } from "@/lib/schemas/site";
import {
  ACCOUNT_LINKS_PER_CLIENT_PER_HOUR,
  ACCOUNT_LINKS_PER_EMAIL_PER_HOUR,
  admitAccountLink,
  requestAccountLink,
  type AccountLinkOptions,
} from "./account-link";
import type { MagicLinkUseStore } from "./magic-link-use";
import { verifyMagicLinkToken } from "./magic-link";

/**
 * Issue #85: the signed-out /account form. Who gets a link, and that nothing
 * about the answer depends on it (the action's single reply is pinned in the
 * page test). The store read runs in both backends.
 */

const ORIGIN = "http://localhost:3000";
const NOW = new Date("2026-10-28T15:00:00.000Z");

/** An in-memory insert-if-absent store, the throttle's one primitive. */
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

function recorder() {
  const sent: EmailMessage[] = [];
  return { sent, sender: { send: async (m: EmailMessage) => void sent.push(m) } };
}

const OWNERS: Record<string, string[]> = {
  "owner@acme.test": ["acme-roofing"],
  "two@acme.test": ["acme-roofing", "acme-plumbing"],
};

let throttleStore: MagicLinkUseStore;
beforeEach(() => {
  process.env.ACCOUNT_MAGIC_LINK_SECRET = "a".repeat(32);
  throttleStore = memoryStore();
});
afterEach(() => {
  delete process.env.ACCOUNT_MAGIC_LINK_SECRET;
});

function opts(over: Partial<AccountLinkOptions> = {}): AccountLinkOptions {
  return {
    origin: ORIGIN,
    client: "203.0.113.7",
    now: NOW,
    throttleStore,
    ownedSlugs: async (email) => OWNERS[email] ?? [],
    saleHold: async () => ({ held: false }),
    businessName: async (slug) => `Business ${slug}`,
    ...over,
  };
}

describe("requestAccountLink: who gets a link", () => {
  it("an owner gets the approved magic_link for the site, to that address, on the request's origin", async () => {
    const { sent, sender } = recorder();
    const out = await requestAccountLink("  Owner@ACME.test ", opts({ sender }));
    expect(out).toEqual({ kind: "done", sent: ["acme-roofing"] });
    expect(sent).toHaveLength(1);
    const msg = sent[0]!;
    expect(msg.to).toBe("owner@acme.test");
    expect(msg.template).toBe("magic_link");
    if (msg.template !== "magic_link") throw new Error("unreachable");
    expect(msg.data.businessName).toBe("Business acme-roofing");
    expect(msg.data.linkUrl.startsWith(`${ORIGIN}/account/verify?token=`)).toBe(true);
    // The link is the existing one: 15 minutes, for this address and this slug.
    expect(msg.data.expiresAt.getTime() - NOW.getTime()).toBe(15 * 60 * 1000);
    const token = decodeURIComponent(msg.data.linkUrl.split("token=")[1]!);
    const verified = await verifyMagicLinkToken(token, { now: NOW });
    expect(verified).toMatchObject({ email: "owner@acme.test", slug: "acme-roofing" });
  });

  it("an address that owns nothing gets nothing", async () => {
    const { sent, sender } = recorder();
    expect(await requestAccountLink("stranger@example.com", opts({ sender }))).toEqual({ kind: "done", sent: [] });
    expect(sent).toHaveLength(0);
  });

  it("an owner of several sites gets one link per site", async () => {
    const { sent, sender } = recorder();
    const out = await requestAccountLink("two@acme.test", opts({ sender }));
    expect(out).toEqual({ kind: "done", sent: ["acme-roofing", "acme-plumbing"] });
    expect(sent.map((m) => m.to)).toEqual(["two@acme.test", "two@acme.test"]);
  });

  it("skips a sample slug and a held site, and still serves the owner's other sites", async () => {
    const { sent, sender } = recorder();
    const out = await requestAccountLink(
      "mixed@acme.test",
      opts({
        sender,
        ownedSlugs: async () => ["tessaloma-plumbing", "held-firm", "acme-roofing"],
        saleHold: async (slug) => (slug === "held-firm" ? { held: true, why: "pack_held" } : { held: false }),
      }),
    );
    expect(out).toEqual({ kind: "done", sent: ["acme-roofing"] });
    expect(sent).toHaveLength(1);
  });

  it("a site with no confirmed business name gets no link", async () => {
    const { sent, sender } = recorder();
    await requestAccountLink("owner@acme.test", opts({ sender, businessName: async () => null }));
    expect(sent).toHaveLength(0);
  });

  it("one failed send does not stop the others", async () => {
    let calls = 0;
    const sender = {
      send: async () => {
        calls += 1;
        if (calls === 1) throw new Error("smtp down");
      },
    };
    expect(await requestAccountLink("two@acme.test", opts({ sender }))).toEqual({ kind: "done", sent: ["acme-plumbing"] });
  });

  it("no sender: nothing is looked up or sent", async () => {
    let looked = 0;
    const out = await requestAccountLink("owner@acme.test", opts({ sender: null, ownedSlugs: async () => (looked++, ["acme-roofing"]) }));
    expect(out).toEqual({ kind: "email_unavailable" });
    expect(looked).toBe(0);
  });

  it("an invalid or overlong address: nothing is looked up or sent", async () => {
    const { sent, sender } = recorder();
    for (const bad of ["", "not-an-email", "a@b", `${"x".repeat(250)}@acme.test`]) {
      expect(await requestAccountLink(bad, opts({ sender }))).toEqual({ kind: "invalid_email" });
    }
    expect(sent).toHaveLength(0);
  });
});

describe("requestAccountLink: throttles", () => {
  it("issue #103: 5 per address per hour, the claim form's, and 10 per client", () => {
    expect(ACCOUNT_LINKS_PER_EMAIL_PER_HOUR).toBe(5);
    expect(ACCOUNT_LINKS_PER_CLIENT_PER_HOUR).toBe(10);
  });

  it("admission decides the throttle before any lookup or send", async () => {
    const { sent, sender } = recorder();
    let looked = 0;
    const admission = await admitAccountLink("owner@acme.test", opts({ sender, ownedSlugs: async () => (looked++, ["acme-roofing"]) }));
    expect(admission.kind).toBe("admitted");
    expect(looked).toBe(0);
    expect(sent).toHaveLength(0);
    if (admission.kind === "admitted") expect(await admission.run()).toEqual({ kind: "done", sent: ["acme-roofing"] });
    expect(sent).toHaveLength(1);
    expect(await admitAccountLink("not-an-email", opts({ sender }))).toEqual({ kind: "invalid_email" });
  });

  it("per address: over the limit, nothing is sent, from any client", async () => {
    const { sent, sender } = recorder();
    for (let i = 0; i < ACCOUNT_LINKS_PER_EMAIL_PER_HOUR; i += 1) {
      await requestAccountLink("owner@acme.test", opts({ sender, client: `198.51.100.${i}` }));
    }
    expect(sent).toHaveLength(ACCOUNT_LINKS_PER_EMAIL_PER_HOUR);
    // 15:00 exactly, the start of an hourly window: the next opens in 3600 seconds.
    expect(await requestAccountLink("owner@acme.test", opts({ sender, client: "198.51.100.99" }))).toEqual({ kind: "rate_limited", retryAfterSeconds: 3600 });
    expect(sent).toHaveLength(ACCOUNT_LINKS_PER_EMAIL_PER_HOUR);
    // The next hour opens again.
    const later = new Date(NOW.getTime() + 3600 * 1000);
    expect(await requestAccountLink("owner@acme.test", opts({ sender, now: later }))).toMatchObject({ kind: "done" });
  });

  it("per client: over the limit, nothing is sent, for any address", async () => {
    const { sent, sender } = recorder();
    for (let i = 0; i < ACCOUNT_LINKS_PER_CLIENT_PER_HOUR; i += 1) {
      await requestAccountLink(`probe${i}@example.com`, opts({ sender }));
    }
    expect(await requestAccountLink("owner@acme.test", opts({ sender }))).toEqual({ kind: "rate_limited", retryAfterSeconds: 3600 });
    expect(sent).toHaveLength(0);
  });

  it("no throttle store: fails closed, nothing is sent", async () => {
    const { sent, sender } = recorder();
    expect(await requestAccountLink("owner@acme.test", opts({ sender, throttleStore: null }))).toEqual({ kind: "rate_limited", retryAfterSeconds: 3600 });
    expect(sent).toHaveLength(0);
  });
});

describe("subscriptionSlugsOwnedBy, in either backend", () => {
  useStoreBackend();
  let dir: string;
  const FIXTURE = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "customerready-account-link-"));
    process.env.NORTHLIGHT_PROSPECTS_DIR = join(dir, "prospects");
    process.env.NORTHLIGHT_SITES_DIR = join(dir, "sites");
    process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR = join(dir, "subscriptions");
    const facts = BusinessFacts.parse(JSON.parse(readFileSync(join(FIXTURE, "facts.json"), "utf8")) as unknown);
    for (const slug of ["aa-roofing", "bb-roofing", "cc-roofing", "dd-roofing"]) await saveProspect({ slug, facts });
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    delete process.env.NORTHLIGHT_PROSPECTS_DIR;
    delete process.env.NORTHLIGHT_SITES_DIR;
    delete process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR;
  });

  it("returns the slugs this address owns, sorted, and never another owner's or an unowned one", async () => {
    await overwriteSubscription({ ...emptySubscription("bb-roofing"), state: "active", ownerEmail: "owner@acme.test" });
    await overwriteSubscription({ ...emptySubscription("aa-roofing"), state: "claimed", ownerEmail: "owner@acme.test" });
    await overwriteSubscription({ ...emptySubscription("cc-roofing"), state: "claimed", ownerEmail: "other@acme.test" });
    await overwriteSubscription(emptySubscription("dd-roofing"));
    expect(await subscriptionSlugsOwnedBy(" Owner@Acme.TEST ")).toEqual(["aa-roofing", "bb-roofing"]);
    expect(await subscriptionSlugsOwnedBy("nobody@acme.test")).toEqual([]);
    expect(await subscriptionSlugsOwnedBy("")).toEqual([]);
  });
});
