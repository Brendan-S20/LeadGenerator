import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FactsGate } from "@/app/_lib/accounts/fact-confirm-gate";
import { memoryDriftItemStore, runDriftCheck } from "./drift";
import { buildGbpDriftDeps, driftInputsOf } from "./drift-wiring";
import { fakeGbpProvider } from "@/lib/providers/gbp";
import { LOCATION, REF, SLUG } from "./testing";
import { memoryGbpStore } from "./store";

/** Issue #64 slice 64-B: the drift deps builder, with fakes. Nothing here reaches Google, a database or the cron. */

const FACTS = { tenantId: "11111111-1111-4111-8111-111111111111", legalName: "Woodward Plumbing LLC", displayName: "Woodward Plumbing", phone: "(313) 555-0100", hours: { Mon: "8-5" }, serviceArea: ["Detroit"], services: [{ name: "Drain cleaning" }] };
const row = (key: string) => ({ key, label: key, lines: [] }) as never;
const confirmedGate = (keys: string[], extra: object = {}): FactsGate => ({ kind: "confirmed", factsVersion: "v", confirmedAt: "2026-12-01T00:00:00Z", rows: keys.map(row), ...extra }) as FactsGate;
const read = (gate: FactsGate, facts: unknown = FACTS) => ({ factsGate: async () => gate, loadFacts: async () => facts });

describe("driftInputsOf", () => {
  it("names only the confirmed profile fields", async () => {
    const r = await driftInputsOf(SLUG, read(confirmedGate(["phone", "services", "licenses"])));
    expect([...r!.confirmed].sort()).toEqual(["phone", "services"]);
    expect(r!.publishedSiteUrl).toBeUndefined();
  });
  it("carries the website link from the shared resolver, and none when it reads null or throws (drift)", async () => {
    const gate = confirmedGate(["phone"]);
    expect((await driftInputsOf(SLUG, { ...read(gate), websiteLink: async () => "https://woodward-plumbing.customerready.app/" }))!.publishedSiteUrl).toBe("https://woodward-plumbing.customerready.app/");
    expect((await driftInputsOf(SLUG, { ...read(gate), websiteLink: async () => null }))!.publishedSiteUrl).toBeUndefined();
    expect((await driftInputsOf(SLUG, { ...read(gate), websiteLink: async () => { throw new Error("read failed"); } }))!.publishedSiteUrl).toBeUndefined();
  });
  it("is null for every gate but a live confirmed one, and for a draft's confirmation", async () => {
    for (const gate of [{ kind: "off" }, { kind: "unavailable", reason: "read_failed" }, { kind: "held", factsVersion: "v", reportedAt: "x" }, { kind: "needs_confirmation", factsVersion: "v", rows: [row("phone")] }, confirmedGate(["phone"], { draft: true })] as FactsGate[]) {
      expect(await driftInputsOf(SLUG, read(gate))).toBeNull();
    }
  });
  it("is null when no profile field is confirmed or the record does not parse", async () => {
    expect(await driftInputsOf(SLUG, read(confirmedGate(["licenses"])))).toBeNull();
    expect(await driftInputsOf(SLUG, read(confirmedGate(["phone"]), null))).toBeNull();
  });
});

describe("buildGbpDriftDeps", () => {
  // The keyed `seen` reads the account link secret from the environment.
  beforeEach(() => void vi.stubEnv("ACCOUNT_MAGIC_LINK_SECRET", "test-only-account-link-secret-0123456789"));
  afterEach(() => void vi.unstubAllEnvs());

  const base = () => ({ store: memoryGbpStore(), items: memoryDriftItemStore(), gbp: () => fakeGbpProvider({}), tierOf: async () => "command" as const, ...read(confirmedGate(["phone"])) });

  it("is null when the store, the item store or the Google adapters are missing", () => {
    expect(buildGbpDriftDeps({ ...base(), store: null })).toBeNull();
    expect(buildGbpDriftDeps({ ...base(), items: null })).toBeNull();
    expect(buildGbpDriftDeps({ ...base(), gbp: () => { throw new Error("no credentials"); } })).toBeNull();
  });

  it("is null in files mode with no overrides (nothing is wired in this environment)", () => {
    expect(buildGbpDriftDeps()).toBeNull();
  });

  it("lists only live connections of tenants with an accepted invitation, and reads the tier", async () => {
    const o = base();
    const invite = await o.store.saveInvite({ tenantSlug: SLUG, invitedBy: "owner:x", invitedAt: new Date() });
    await o.store.updateInvite(invite.id, { state: "accepted", ref: REF, acceptedAt: new Date() });
    const live = await o.store.saveConnection({ tenantSlug: SLUG, ref: REF, inviteId: invite.id, grantedAt: new Date() });
    const deps = buildGbpDriftDeps(o)!;
    expect((await deps.connections()).map((c) => c.id)).toEqual([live.id]);
    expect(await deps.tierOf(SLUG)).toBe("command");
    await o.store.revokeConnection(live.id, new Date());
    expect(await deps.connections()).toEqual([]);
  });

  it("still lists the other tenants when one tenant's connections cannot be read, and fails when none can", async () => {
    const o = base();
    for (const [tenantSlug, locationId] of [["broken-co", "1111111111"], [SLUG, REF.locationId]] as const) {
      const ref = { ...REF, locationId };
      const invite = await o.store.saveInvite({ tenantSlug, invitedBy: "owner:x", invitedAt: new Date() });
      await o.store.updateInvite(invite.id, { state: "accepted", ref, acceptedAt: new Date() });
      await o.store.saveConnection({ tenantSlug, ref, inviteId: invite.id, grantedAt: new Date() });
    }
    const connections = o.store.connections.bind(o.store);
    o.store.connections = async (slug) => {
      if (slug === "broken-co") throw new Error("read failed");
      return connections(slug);
    };
    expect((await buildGbpDriftDeps(o)!.connections()).map((c) => c.tenantSlug)).toEqual([SLUG]);
    // The run result names the tenant it left out.
    expect(await runDriftCheck({ ...buildGbpDriftDeps(o)!, enabled: true })).toMatchObject({ status: "ran", unread: ["broken-co"] });
    o.store.connections = async () => {
      throw new Error("read failed");
    };
    await expect(buildGbpDriftDeps(o)!.connections()).rejects.toThrow("read failed");
  });

  it("skips a tenant with no paid tier; Growth and Command are checked, and no Google write or log row happens", async () => {
    const o = base();
    const invite = await o.store.saveInvite({ tenantSlug: SLUG, invitedBy: "owner:x", invitedAt: new Date() });
    await o.store.updateInvite(invite.id, { state: "accepted", ref: REF, acceptedAt: new Date() });
    await o.store.saveConnection({ tenantSlug: SLUG, ref: REF, inviteId: invite.id, grantedAt: new Date() });
    await o.store.grant({ tenantSlug: SLUG, class: "profile_info", grantedBy: "owner:x", grantedAt: new Date(), method: "portal_toggle", evidence: "words" });
    const gbp = fakeGbpProvider({ locations: [LOCATION] });
    const growth = await runDriftCheck({ ...buildGbpDriftDeps({ ...o, gbp: () => gbp, tierOf: async () => null })!, enabled: true });
    expect(growth).toMatchObject({ status: "ran", skipped: 1, checked: 0 });
    const command = await runDriftCheck({ ...buildGbpDriftDeps({ ...o, gbp: () => gbp })!, enabled: true });
    expect(command).toMatchObject({ status: "ran", checked: 1 });
    // Nothing on this profile was written by us, so Growth is asked nothing.
    const paid = await runDriftCheck({ ...buildGbpDriftDeps({ ...o, items: memoryDriftItemStore(), gbp: () => gbp, tierOf: async () => "growth" })!, enabled: true });
    expect(paid).toMatchObject({ status: "ran", checked: 1, opened: 0 });
    expect(gbp.writes).toEqual([]);
    expect(await o.store.actions(SLUG)).toEqual([]);
  });
});
