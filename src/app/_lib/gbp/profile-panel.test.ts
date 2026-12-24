import { describe, expect, it } from "vitest";
import type { DriftInputs } from "./drift";
import { approveOwnerProfileSync, ownerProfileSyncView, type ProfilePanelDeps } from "./profile-panel";
import { memoryGbpStore } from "./store";
import { REF, SLUG, connectedManager, noticeReady } from "./testing";

const NOW = new Date("2026-11-09T15:00:00Z");
const hours = { mon: "8:00-17:00", tue: "8:00-17:00", wed: "8:00-17:00", thu: "8:00-17:00", fri: "8:00-18:00", sat: "closed", sun: "closed" };
const inputs = (h: Record<string, string> = hours, confirmed: string[] = ["phone", "hours"], services: { name: string }[] = [], publishedSiteUrl?: string): DriftInputs => ({
  facts: { phone: "313-555-0142", hours: h, serviceArea: [], services } as unknown as DriftInputs["facts"],
  confirmed: new Set(confirmed),
  ...(publishedSiteUrl ? { publishedSiteUrl } : {}),
});
const idsOf = (v: Awaited<ReturnType<typeof ownerProfileSyncView>>) => (v.kind === "preview" ? [v.planId, v.connectionId] as const : ["", ""] as const);

async function setup(over: Partial<ProfilePanelDeps> = {}, facts: () => DriftInputs | null = () => inputs()) {
  const { store, gbp } = await connectedManager({ store: memoryGbpStore(), now: NOW });
  let built = 0;
  const notices: unknown[] = [];
  const deps: ProfilePanelDeps = {
    planOf: async () => ({ state: "active", tier: "growth" }),
    enabled: true,
    noticeReady,
    store,
    gbp: () => {
      built++;
      return gbp;
    },
    inputsOf: async () => facts(),
    notify: async (w) => void notices.push(w),
    ...over,
  };
  return { store, gbp, deps, built: () => built, notices };
}

describe("the /account profile panel (issue #64, slice 64-A)", () => {
  it("is hidden with GBP_ENABLED off and reads nothing: no store, no facts, no Google", async () => {
    let read = 0;
    const deps: ProfilePanelDeps = {
    planOf: async () => ({ state: "active", tier: "growth" }),
      store: memoryGbpStore(),
      gbp: () => {
        throw new Error("Google built while off");
      },
      inputsOf: async () => {
        read++;
        return inputs();
      },
      notify: async () => {
        throw new Error("notified while off");
      },
    };
    expect(await ownerProfileSyncView(SLUG, deps)).toEqual({ kind: "hidden" });
    expect(await approveOwnerProfileSync(SLUG, "a".repeat(64), "conn", deps)).toBe("unavailable");
    expect(read).toBe(0);
  });

  it("shows the plan with its id and writes nothing", async () => {
    const { deps, gbp, store } = await setup();
    const v = await ownerProfileSyncView(SLUG, deps);
    expect(v.kind).toBe("preview");
    expect(v.kind === "preview" && v.changes.map((c) => c.label)).toEqual(["Hours"]);
    expect(v.kind === "preview" && v.planId).toMatch(/^[0-9a-f]{64}$/);
    expect(gbp.writes).toHaveLength(0);
    expect(await store.actions(SLUG)).toHaveLength(0);
  });

  it("approving the exact plan shown writes once; afterwards the profile matches", async () => {
    const { deps, gbp, notices } = await setup();
    const v = await ownerProfileSyncView(SLUG, deps);
    expect(await approveOwnerProfileSync(SLUG, ...idsOf(v), deps)).toBe("written");
    expect(gbp.writes).toHaveLength(1);
    expect(notices).toEqual([{ slug: SLUG, actionId: expect.any(String), changes: [expect.objectContaining({ label: "Hours" })] }]);
    expect(await ownerProfileSyncView(SLUG, deps)).toEqual({ kind: "matches" });
  });

  it("a plan that moved after the owner looked writes nothing and shows the new one", async () => {
    let h = hours;
    const { deps, gbp } = await setup({}, () => inputs(h));
    const v = await ownerProfileSyncView(SLUG, deps);
    h = { ...hours, sat: "9:00-12:00" };
    expect(await approveOwnerProfileSync(SLUG, ...idsOf(v), deps)).toBe("plan_changed");
    expect(gbp.writes).toHaveLength(0);
    const after = await ownerProfileSyncView(SLUG, deps, true);
    expect(after.kind === "preview" && after.moved).toBe(true);
    expect(after.kind === "preview" && after.planId).not.toBe(v.kind === "preview" && v.planId);
  });

  it("refuses a malformed or unseen plan id without writing", async () => {
    const { deps, gbp, built } = await setup();
    const [, connectionId] = idsOf(await ownerProfileSyncView(SLUG, deps));
    expect(await approveOwnerProfileSync(SLUG, "not-a-plan", connectionId, deps)).toBe("unavailable");
    expect(built()).toBe(1);
    expect(await approveOwnerProfileSync(SLUG, "0".repeat(64), connectionId, deps)).toBe("plan_changed");
    expect(gbp.writes).toHaveLength(0);
  });

  it("another tenant cannot approve: no connection of its own, nothing read from Google", async () => {
    const { deps, gbp, built } = await setup();
    const v = await ownerProfileSyncView(SLUG, deps);
    expect(await approveOwnerProfileSync("someone-else", ...idsOf(v), deps)).toBe("unavailable");
    expect(built()).toBe(1);
    expect(gbp.writes).toHaveLength(0);
  });

  it("stays hidden with no confirmed facts or no store", async () => {
    expect(await ownerProfileSyncView(SLUG, (await setup({}, () => null)).deps)).toEqual({ kind: "hidden" });
    expect(await ownerProfileSyncView(SLUG, (await setup({ store: null })).deps)).toEqual({ kind: "hidden" });
  });

  it("an approval for another connection than the live one writes nothing", async () => {
    const { deps, gbp } = await setup();
    const [planId] = idsOf(await ownerProfileSyncView(SLUG, deps));
    expect(await approveOwnerProfileSync(SLUG, planId, "some-other-connection", deps)).toBe("plan_changed");
    expect(gbp.writes).toHaveLength(0);
  });

  describe("line 5 only when the profile really matches (Sentry, PR #631)", () => {
    it("phone and hours compared and equal: matches", async () => {
      const { deps } = await setup({}, () => inputs({ ...hours, fri: "8:00-17:00" }));
      expect(await ownerProfileSyncView(SLUG, deps)).toEqual({ kind: "matches" });
    });

    it("A: hours changed on Google after our write: hidden, not matches", async () => {
      const { deps, gbp } = await setup();
      const v = await ownerProfileSyncView(SLUG, deps);
      expect(await approveOwnerProfileSync(SLUG, ...idsOf(v), deps)).toBe("written");
      await gbp.updateInfo({ ref: REF, patch: { hours: { ...hours, mon: "9:00-12:00" } }, consentGrantId: "6f1c2a4e-1d2b-4c3d-9e8f-0a1b2c3d4e5f" });
      expect(await ownerProfileSyncView(SLUG, deps)).toEqual({ kind: "hidden" });
    });

    it("B: a pending Google update on hours: hidden", async () => {
      const { deps, gbp } = await setup();
      gbp.suggest(REF, ["regularHours"]);
      expect(await ownerProfileSyncView(SLUG, deps)).toEqual({ kind: "hidden" });
    });

    it("C: confirmed split hours that cannot be written: hidden", async () => {
      const { deps } = await setup({}, () => inputs({ ...hours, mon: "8:00-12:00, 13:00-17:00" }, ["hours"]));
      expect(await ownerProfileSyncView(SLUG, deps)).toEqual({ kind: "hidden" });
    });

    it("D: only services confirmed, nothing compared: hidden", async () => {
      const { deps } = await setup({}, () => inputs(hours, ["services"], [{ name: "Drain cleaning" }]));
      expect(await ownerProfileSyncView(SLUG, deps)).toEqual({ kind: "hidden" });
    });
  });

  describe("the website link (#64): the owner approves the exact link", () => {
    const CR = "https://woodward-plumbing.customerready.app/";
    const labels = (v: Awaited<ReturnType<typeof ownerProfileSyncView>>) => (v.kind === "preview" ? v.changes.map((c) => c.label) : []);

    it("plans the Website line with the link, and approving writes that link", async () => {
      const { deps, gbp } = await setup({}, () => inputs(hours, ["phone", "hours"], [], CR));
      const v = await ownerProfileSyncView(SLUG, deps);
      expect(labels(v)).toContain("Website");
      expect(await approveOwnerProfileSync(SLUG, ...idsOf(v), deps)).toBe("written");
      expect(JSON.stringify(gbp.writes)).toContain(CR);
    });

    it("plans no Website line when there is no link (unpublished, unverified or read error)", async () => {
      const { deps } = await setup();
      expect(labels(await ownerProfileSyncView(SLUG, deps))).toEqual(["Hours"]);
    });

    it("the address changing between view and approve sends nothing", async () => {
      let url: string | undefined = CR;
      const { deps, gbp } = await setup({}, () => inputs(hours, ["phone", "hours"], [], url));
      const v = await ownerProfileSyncView(SLUG, deps);
      url = "https://woodwardplumbing.com/";
      expect(await approveOwnerProfileSync(SLUG, ...idsOf(v), deps)).toBe("plan_changed");
      expect(gbp.writes).toHaveLength(0);
    });

    it("the link vanishing between view and approve (site unpublished, domain removed) sends nothing", async () => {
      let url: string | undefined = CR;
      const { deps, gbp } = await setup({}, () => inputs(hours, ["phone", "hours"], [], url));
      const v = await ownerProfileSyncView(SLUG, deps);
      url = undefined;
      expect(await approveOwnerProfileSync(SLUG, ...idsOf(v), deps)).toBe("plan_changed");
      expect(gbp.writes).toHaveLength(0);
    });

    it("a preview or tokened link is refused by the planner and never written", async () => {
      for (const bad of ["https://woodward-plumbing.customerready.app/?token=abc", "http://woodward-plumbing.customerready.app/"]) {
        const { deps, gbp } = await setup({}, () => inputs(hours, ["phone", "hours"], [], bad));
        const v = await ownerProfileSyncView(SLUG, deps);
        expect(labels(v)).not.toContain("Website");
        await approveOwnerProfileSync(SLUG, ...idsOf(v), deps);
        expect(JSON.stringify(gbp.writes)).not.toContain("token");
        expect(JSON.stringify(gbp.writes)).not.toContain("http://");
      }
    });
  });
});

describe("the approval covers what Google showed", () => {
  it("a field we never wrote that changed on Google after the owner looked is a moved plan", async () => {
    const { deps, gbp } = await setup();
    const v = await ownerProfileSyncView(SLUG, deps);
    await gbp.updateInfo({ ref: REF, patch: { hours: { mon: "10:00-14:00" } }, consentGrantId: "00000000-0000-4000-8000-000000000000" });
    expect(await approveOwnerProfileSync(SLUG, ...idsOf(v), deps)).toBe("plan_changed");
    expect(gbp.writes).toHaveLength(1);
    expect(JSON.stringify(v)).not.toContain("seen");
  });
});
