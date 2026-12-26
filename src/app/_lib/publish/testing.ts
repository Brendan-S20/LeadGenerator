import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setProviders } from "@/lib/providers";
import { fakeModelProvider } from "@/lib/providers/models/fake";
import { parseFixtureProof } from "@/lib/pipeline/fixture-proof";
import { BusinessFacts, type ProofFeed } from "@/lib/schemas/site";
import { emptySubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import type { ServedGateAuditSource } from "@/app/_lib/ops/served-gate-audit";
import { buildCandidate } from "@/app/_lib/sites/candidate";
import type { ProspectRecord, ServedSite } from "@/app/_lib/sites/store";
import { filesPublishStore, type PublishStore } from "./store";

/** Test helpers for the publish modules: a built vandenberg replay, a source over it, and a files store in a temp dir. */

export const VANDENBERG = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");

export function useFixtureModels(): void {
  setProviders({
    models: fakeModelProvider(VANDENBERG),
    places: null as never,
    gbp: null as never,
    domains: null as never,
    email: null as never,
    outbound: null as never,
  });
}

export function vandenbergFacts(): BusinessFacts {
  return BusinessFacts.parse(JSON.parse(readFileSync(join(VANDENBERG, "facts.json"), "utf8")) as unknown);
}

/** The fixture's proof: invented composite reviews, allowed on a preview, never on a publish. */
export function vandenbergProof(): ProofFeed {
  return parseFixtureProof(readFileSync(join(VANDENBERG, "proof.json"), "utf8"), join(VANDENBERG, "proof.json"));
}

/** The same reviews as the owner supplied them in writing (INV-22 case 2): allowed on both surfaces. */
export function ownerSuppliedProof(): ProofFeed {
  const proof = vandenbergProof();
  return {
    ...proof,
    aggregateProvenance: "owner_supplied",
    reviews: proof.reviews.map((r) => ({ ...r, provenance: "owner_supplied" as const, suppliedOn: "2026-10-01" })),
  } as ProofFeed;
}

/** A served version built by the fixture replay, as the store would hand it back. */
export async function builtServed(slug: string, record: ProspectRecord, ref = "v1", tier?: string): Promise<ServedSite> {
  useFixtureModels();
  const built = await buildCandidate({ slug, record, stockPort: null, channel: "fixture-replay", startedAt: new Date("2026-10-17T12:00:00.000Z"), ...(tier ? { tier } : {}) });
  if (built.status !== "built") throw new Error(`the vandenberg replay should build for ${slug}: ${JSON.stringify(built).slice(0, 600)}`);
  return { ref, pages: built.site.pages, generation: built.site.generation, inputs: built.site.inputs };
}

/** A read source over one tenant's record and served version. Swap either by assignment. */
export function stubSource(state: { record: ProspectRecord | null; served: ServedSite | null }): ServedGateAuditSource {
  return {
    backend: "files",
    listSlugs: async () => (state.record ? [state.record.slug] : []),
    prospect: async () => state.record,
    served: async () => state.served,
    ownerTables: () => {
      throw new Error("no owner photos in this fixture");
    },
  };
}

export function tempPublishStore(): PublishStore {
  return filesPublishStore({ publishRoot: mkdtempSync(join(tmpdir(), "publish-")) });
}

export function activePlan(slug: string, patch: Partial<SubscriptionRecord> = {}): SubscriptionRecord {
  return {
    ...emptySubscription(slug),
    state: "active",
    live: true,
    tier: "foundation",
    ownerEmail: "owner@alpha.example",
    accountId: "acct_alpha",
    activeSessionId: "cs_live_alpha",
    ...patch,
  };
}

/** `activePlan` with a live invoice that took money: a paying customer (`isPayingPlan`), which is what search listing needs. */
export function paidPlan(slug: string, patch: Partial<SubscriptionRecord> = {}): SubscriptionRecord {
  return activePlan(slug, {
    receipts: [{ key: "invoice.paid:in_1", type: "invoice.paid", at: "2026-11-01T12:00:00.000Z", invoiceId: "in_1", amountPaidCents: 14900, currency: "usd", tier: "foundation", live: true }],
    ...patch,
  });
}
