import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BusinessFacts } from "@/lib/schemas/site";
import { FACT_CONFIRM_STEP_ENABLED } from "@/app/_lib/accounts/fact-confirm-flag";
import { emptySubscription, overwriteSubscription } from "@/app/_lib/billing/store";
import type { SubscriptionState } from "@/app/_lib/billing/state";
import { filesAttestationStore, recordConfirmation, type AttestationStore } from "./attestations";
import { isPaidState, PAID_SUBSCRIPTION_STATES, paidFactsRefusal, type PaidFactsDeps } from "./facts-confirmed";
import { factsDigest } from "./inputs";
import { regenerateSite, REGENERATE_REFUSALS, type RegenerateDeps } from "./regenerate";
import type { ProspectRecord, ServedSite } from "./store";

/**
 * docs/03, "Ruling 2026-09-29 (sprint kk6)", KK6-F5: a regenerate of a paid
 * tenant's site whose facts version the owner has not confirmed is refused,
 * before any model call. Unpaid tenants are unaffected, and while
 * `FACT_CONFIRM_STEP_ENABLED` is false the check reads nothing and refuses
 * nothing (no confirmation can exist while the step is off).
 */

const VANDENBERG = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");
const SLUG = "paid-roofing";
const facts = () => BusinessFacts.parse(JSON.parse(readFileSync(join(VANDENBERG, "facts.json"), "utf8")) as unknown);
const ACCOUNT = "acct_aaaaaaaaaaaaaaaaaaaaaaaa";

let dir: string;
let store: AttestationStore;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "northlight-f5-"));
  store = filesAttestationStore(dir);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const confirm = (f: BusinessFacts) =>
  recordConfirmation(SLUG, { facts: f, factsVersion: factsDigest(f), actor: ACCOUNT, wording: "placeholder wording" }, store);

const on = (state: SubscriptionState, over: Partial<PaidFactsDeps> = {}): PaidFactsDeps => ({
  enabled: true,
  subscriptionState: async () => state,
  store,
  ...over,
});

describe("paidFactsRefusal", () => {
  it("paid means active, past_due or canceled; none and claimed are unpaid", () => {
    expect([...PAID_SUBSCRIPTION_STATES].sort()).toEqual(["active", "canceled", "past_due"]);
    expect(isPaidState("none")).toBe(false);
    expect(isPaidState("claimed")).toBe(false);
  });

  it("flag off: refuses nothing and reads nothing", async () => {
    let reads = 0;
    const refusal = await paidFactsRefusal(SLUG, facts(), {
      enabled: false,
      subscriptionState: async () => {
        reads += 1;
        return "active";
      },
      store: null,
    });
    expect(refusal).toBeNull();
    expect(reads).toBe(0);
  });

  it("an unpaid tenant is unaffected, with or without a confirmation", async () => {
    for (const state of ["none", "claimed"] as const) {
      expect(await paidFactsRefusal(SLUG, facts(), on(state, { store: null }))).toBeNull();
    }
  });

  it("a paid tenant with no confirmation of this facts version is refused", async () => {
    for (const state of PAID_SUBSCRIPTION_STATES) {
      expect(await paidFactsRefusal(SLUG, facts(), on(state))).toBe("facts_unconfirmed");
    }
  });

  it("a confirmation of an older facts version does not count", async () => {
    const old = facts();
    await confirm(old);
    const edited: BusinessFacts = { ...old, hours: { ...old.hours, sun: "by appointment" } };
    expect(factsDigest(edited)).not.toBe(factsDigest(old));
    expect(await paidFactsRefusal(SLUG, edited, on("active"))).toBe("facts_unconfirmed");
  });

  it("a paid tenant whose owner confirmed exactly this version passes", async () => {
    const f = facts();
    await confirm(f);
    expect(await paidFactsRefusal(SLUG, f, on("active"))).toBeNull();
  });

  it("fails closed: no store, or a store that throws, is refused for a paid tenant", async () => {
    expect(await paidFactsRefusal(SLUG, facts(), on("active", { store: null }))).toBe("facts_confirm_unavailable");
    const broken: AttestationStore = {
      ...store,
      attestations: { ...store.attestations, listBySlug: async () => Promise.reject(new Error("down")) },
    };
    expect(await paidFactsRefusal(SLUG, facts(), on("active", { store: broken }))).toBe("facts_confirm_unavailable");
    const subscriptionDown = on("active", { subscriptionState: async () => Promise.reject(new Error("down")) });
    expect(await paidFactsRefusal(SLUG, facts(), subscriptionDown)).toBe("facts_confirm_unavailable");
  });
});

// ------------------------------------------------------------ the regenerate

class ReachedBuild extends Error {}

function regenerateDeps(check: RegenerateDeps["factsConfirmation"], builds: { n: number }): RegenerateDeps {
  const record: ProspectRecord = { slug: SLUG, facts: facts() };
  const served: ServedSite = { ref: "ref-1", pages: { "/": "<html></html>" }, generation: {} as never, inputs: null };
  return {
    prospect: async () => record,
    readServed: async () => served,
    promote: async () => {
      throw new Error("never reached");
    },
    recordDiscard: async () => {
      throw new Error("never reached");
    },
    firstGeneration: async () => {
      throw new Error("never reached");
    },
    claimed: async () => false,
    recipient: async () => null,
    siteLink: async () => "https://x.test/",
    email: null,
    replyTo: null,
    channel: () => "fixture-replay",
    stockPort: null,
    build: async () => {
      builds.n += 1;
      throw new ReachedBuild();
    },
    ...(check ? { factsConfirmation: check } : {}),
  };
}

describe("KK6-F5: the regenerate refuses a paid tenant's unconfirmed facts before any model call", () => {
  it("names the two refusals in the closed list", () => {
    expect(REGENERATE_REFUSALS).toContain("facts_unconfirmed");
    expect(REGENERATE_REFUSALS).toContain("facts_confirm_unavailable");
  });

  it("paid and unconfirmed: refused, nothing built", async () => {
    const builds = { n: 0 };
    const outcome = await regenerateSite(SLUG, regenerateDeps((s, f) => paidFactsRefusal(s, f, on("active")), builds));
    expect(outcome).toEqual({ kind: "refused", reason: "facts_unconfirmed" });
    expect(builds.n).toBe(0);
  });

  it("paid with the store unreadable: refused, nothing built", async () => {
    const builds = { n: 0 };
    const outcome = await regenerateSite(SLUG, regenerateDeps((s, f) => paidFactsRefusal(s, f, on("past_due", { store: null })), builds));
    expect(outcome).toEqual({ kind: "refused", reason: "facts_confirm_unavailable" });
    expect(builds.n).toBe(0);
  });

  it("paid and confirmed at the record's version: goes on to build", async () => {
    await confirm(facts());
    const builds = { n: 0 };
    await expect(regenerateSite(SLUG, regenerateDeps((s, f) => paidFactsRefusal(s, f, on("active")), builds))).rejects.toBeInstanceOf(ReachedBuild);
    expect(builds.n).toBe(1);
  });

  it("an unpaid preview goes on to build, confirmed or not", async () => {
    const builds = { n: 0 };
    await expect(regenerateSite(SLUG, regenerateDeps((s, f) => paidFactsRefusal(s, f, on("none")), builds))).rejects.toBeInstanceOf(ReachedBuild);
    expect(builds.n).toBe(1);
  });

  it("the default check follows FACT_CONFIRM_STEP_ENABLED, on since kk25: the real stores refuse a paid unconfirmed rebuild, and pass it once confirmed", async () => {
    expect(FACT_CONFIRM_STEP_ENABLED).toBe(true);
    const subs = join(dir, "subscriptions");
    const saved = { subs: process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR, facts: process.env.NORTHLIGHT_FACT_CONFIRM_DIR };
    process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR = subs;
    process.env.NORTHLIGHT_FACT_CONFIRM_DIR = dir;
    try {
      await overwriteSubscription({ ...emptySubscription(SLUG), state: "active", ownerEmail: "owner@paid.test" }, { subscriptionsRoot: subs });
      const refusedBuilds = { n: 0 };
      expect(await regenerateSite(SLUG, regenerateDeps(undefined, refusedBuilds))).toEqual({ kind: "refused", reason: "facts_unconfirmed" });
      expect(refusedBuilds.n).toBe(0);
      await confirm(facts());
      const builds = { n: 0 };
      await expect(regenerateSite(SLUG, regenerateDeps(undefined, builds))).rejects.toBeInstanceOf(ReachedBuild);
      expect(builds.n).toBe(1);
    } finally {
      if (saved.subs === undefined) delete process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR;
      else process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR = saved.subs;
      if (saved.facts === undefined) delete process.env.NORTHLIGHT_FACT_CONFIRM_DIR;
      else process.env.NORTHLIGHT_FACT_CONFIRM_DIR = saved.facts;
    }
  });

  it("the off path, by the explicit override: a paid unconfirmed rebuild goes on to build", async () => {
    const builds = { n: 0 };
    await expect(regenerateSite(SLUG, regenerateDeps((s, f) => paidFactsRefusal(s, f, on("active", { enabled: false })), builds))).rejects.toBeInstanceOf(ReachedBuild);
    expect(builds.n).toBe(1);
  });
});
