import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * PB1a (docs/03, "Ruling 2026-09-30 (sprint kk23b): PB1a held line"): for a
 * `pack_held` tenant the account page renders the held line once, in the
 * claimed status line's place and in the plans' place, and none of the plan
 * buttons, the pick line, the three CLAIMED_FACTS_LINES, FACTS_PLANS_WAIT_LINE
 * or the confirm step. The hold wins with FACT_CONFIRM_STEP_ENABLED on or off,
 * and `chooseTierAction` still refuses. The other sale-hold reasons show the
 * approved F2 unavailable line instead.
 *
 * Composed through the real `page.tsx` and `view.tsx`, with the page's reads
 * replaced: the flag is a live getter so both values run in one file, and the
 * facts gate is what the flag gives (off, or the step waiting on the owner).
 */

const state = vi.hoisted(() => ({
  flagOn: false,
  sub: "claimed" as "claimed" | "canceled",
  hold: { held: true, why: "pack_held" } as { held: false } | { held: true; why: "pack_held" | "no_site" | "no_inputs" | "read_failed" },
  gateCalls: 0,
  billingCalls: 0,
}));

vi.mock("@/app/_lib/accounts/fact-confirm-flag", () => ({
  get FACT_CONFIRM_STEP_ENABLED() {
    return state.flagOn;
  },
}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("@/app/_lib/accounts/current-session", () => ({
  currentSession: async () => ({ slug: "counsel-firm", accountId: "acct_c", email: "owner@counsel.test" }),
}));
vi.mock("@/app/_lib/sites/store", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/sites/store")>()),
  loadProspect: async () => ({ slug: "counsel-firm", facts: { displayName: "Counsel Firm" } }),
}));
vi.mock("@/app/_lib/billing/store", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/billing/store")>()),
  loadSubscription: async (slug: string) => {
    const { emptySubscription } = await orig<typeof import("@/app/_lib/billing/store")>();
    return { ...emptySubscription(slug), state: state.sub, ownerEmail: "owner@counsel.test", canceledAt: state.sub === "canceled" ? "2026-09-20T00:00:00.000Z" : null };
  },
}));
vi.mock("@/app/_lib/accounts/tenant-state", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/accounts/tenant-state")>()),
  canceledSiteOf: async () => ({ kind: "up" }),
  profileManagerAccessOf: async () => false,
  tenantDomainOf: async () => ({ kind: "none" }),
}));
vi.mock("@/app/_lib/preview-token", () => ({
  mintPreviewToken: async () => {
    throw new Error("no preview secret here");
  },
}));
vi.mock("@/app/_lib/billing/bootstrap", () => ({
  ensureBillingProvider: () => {
    state.billingCalls += 1;
  },
  currentFakeBilling: vi.fn(),
}));
vi.mock("@/app/_lib/billing/sale-hold", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/billing/sale-hold")>()),
  saleHoldOf: async () => state.hold,
}));
vi.mock("@/app/_lib/accounts/fact-confirm", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/accounts/fact-confirm")>()),
  loadFactsGate: async () => {
    state.gateCalls += 1;
    return state.flagOn
      ? { kind: "needs_confirmation", factsVersion: "a".repeat(64), rows: [{ key: "displayName", label: "Business name", lines: ["Counsel Firm"] }] }
      : { kind: "off" };
  },
}));

const { default: AccountPage } = await import("./page");
const { chooseTierAction } = await import("./actions");
const { ACCOUNT_STATE_COPY, CLAIMED_FACTS_LINES, PACK_HELD_LINE, PACK_HELD_TITLE } = await import("@/app/_lib/accounts/copy");
const copy = await import("@/app/_lib/accounts/fact-confirm-copy");

async function page(): Promise<string> {
  const html = renderToStaticMarkup(await AccountPage({ searchParams: Promise.resolve({ tab: "plan" }) }));
  return html.replace(/&#x27;/g, "'");
}

const count = (html: string, s: string) => html.split(s).length - 1;

const NEVER = [
  ACCOUNT_STATE_COPY.claimed,
  ...Object.values(CLAIMED_FACTS_LINES),
  copy.FACTS_PLANS_WAIT_LINE,
  copy.FACTS_STEP_HEADING,
  copy.FACTS_STEP_INTRO,
  copy.FACTS_ATTEST_LABEL,
  copy.FACTS_CONFIRM_BUTTON,
  copy.FACTS_REPORT_SUMMARY,
  copy.FACTS_REPORT_BUTTON,
];

beforeEach(() => {
  state.sub = "claimed";
  state.hold = { held: true, why: "pack_held" };
  state.gateCalls = 0;
  state.billingCalls = 0;
});

describe("PB1a: the pinned strings", () => {
  it("are the approved text, character for character", () => {
    expect(PACK_HELD_LINE).toBe("Plans are not open yet for businesses like yours.");
    expect(PACK_HELD_TITLE).toBe("Not open yet");
  });
});

for (const flagOn of [false, true]) {
  describe(`PB1a on /account, FACT_CONFIRM_STEP_ENABLED ${flagOn ? "on" : "off"}`, () => {
    beforeEach(() => {
      state.flagOn = flagOn;
    });

    it("a claimed pack_held tenant: the held line exactly once, and nothing of the plans or the step", async () => {
      const html = await page();
      expect(count(html, PACK_HELD_LINE)).toBe(1);
      for (const s of NEVER) expect(html, s).not.toContain(s);
      expect(html).not.toContain('name="tier"');
      expect(html).not.toMatch(/Choose (Foundation|Growth|Pro|Premium)/);
      expect(html).not.toContain("Choose a plan");
      expect(state.gateCalls).toBe(0);
    });

    it("a canceled pack_held tenant: its canceled line stays, and the held line takes the plans' place once", async () => {
      state.sub = "canceled";
      const html = await page();
      expect(html).toContain(ACCOUNT_STATE_COPY.canceled);
      expect(count(html, PACK_HELD_LINE)).toBe(1);
      for (const s of NEVER) expect(html, s).not.toContain(s);
      expect(html).not.toContain('name="tier"');
    });

    it("chooseTierAction still refuses a held tenant, before billing", async () => {
      const form = new FormData();
      form.set("tier", "foundation");
      let to = "";
      try {
        await chooseTierAction(form);
      } catch (err) {
        to = (err as { to?: string }).to ?? "";
      }
      expect(to).toBe("/account?error=cannot_choose_tier");
      expect(state.billingCalls).toBe(0);
    });

    it("the other hold reasons show the approved F2 unavailable line, never the held line", async () => {
      for (const why of ["no_site", "no_inputs", "read_failed"] as const) {
        state.hold = { held: true, why };
        const html = await page();
        expect(html, why).not.toContain(PACK_HELD_LINE);
        expect(count(html, CLAIMED_FACTS_LINES.unavailable), why).toBe(1);
        expect(html, why).not.toContain('name="tier"');
        expect(html, why).not.toContain(ACCOUNT_STATE_COPY.claimed);
      }
    });

    it("an open tenant is unchanged: no held line", async () => {
      state.hold = { held: false };
      const html = await page();
      expect(html).not.toContain(PACK_HELD_LINE);
      expect(state.gateCalls).toBe(1);
    });
  });
}
