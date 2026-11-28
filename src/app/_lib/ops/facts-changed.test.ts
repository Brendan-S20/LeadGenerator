import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BusinessFacts } from "@/lib/schemas/site";
import { parseFixtureProof } from "@/lib/pipeline/fixture-proof";
import { factsDigest, type StoredSiteInputs } from "@/app/_lib/sites/inputs";
import { loadProspect, saveProspect, type ProspectRecord, type ServedSite, type StoreRoots } from "@/app/_lib/sites/store";
import { filesOwnerEnteredStore, guardedOwnerEnteredStore, type OwnerEnteredStore } from "@/app/_lib/sites/owner-entered-facts";
import { saveOwnerAddress } from "@/app/_lib/accounts/owner-address";
import type { AttentionGroup, NeedsAttentionView } from "./dashboard";
import { homeActions } from "./home-actions";
import { workQueue } from "./work-queue";
import { factsChangedGroup } from "./facts-changed";

/**
 * Issue #239: saving an owner street address puts a "Facts changed, rebuild"
 * task in the ops Work queue, because the live version was built from the
 * facts before the save. Files backend in a temp directory, the vandenberg
 * fixture (a Michigan roofer, trades_replacement), no model spend, no network.
 */

const VANDENBERG = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");
const fixtureFacts = () => BusinessFacts.parse(JSON.parse(readFileSync(join(VANDENBERG, "facts.json"), "utf8")) as unknown);
const proof = () => parseFixtureProof(readFileSync(join(VANDENBERG, "proof.json"), "utf8"), join(VANDENBERG, "proof.json"));

const SLUG = "facts-changed-roofing";
const ACCOUNT = "acct_owner_239";
const NOW = new Date("2026-11-28T16:00:00.000Z");

let dir: string;
let roots: StoreRoots;
let ledger: OwnerEnteredStore;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "nl-facts-changed-"));
  roots = { prospectsRoot: join(dir, "prospects"), sitesRoot: join(dir, "sites") };
  ledger = guardedOwnerEnteredStore(filesOwnerEnteredStore(join(dir, "facts")));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

async function seedNoStreet(): Promise<ProspectRecord> {
  const { street: _street, ...rest } = fixtureFacts();
  const record: ProspectRecord = { slug: SLUG, facts: BusinessFacts.parse(rest), proof: proof(), vertical: "trades_replacement" };
  await saveProspect(record, roots);
  return record;
}

/** A live version that records the digest of the facts it was built from, as `buildCandidate` does. */
function servedFrom(facts: BusinessFacts): Pick<ServedSite, "ref" | "generation" | "inputs"> {
  return {
    ref: "v-live-1",
    generation: { finishedAt: "2026-11-20T12:00:00.000Z" } as ServedSite["generation"],
    inputs: { factsSha256: factsDigest(facts) } as StoredSiteInputs,
  };
}

const empty: AttentionGroup = { modeled: true, rows: [] };
function viewWith(factsChanged: AttentionGroup): NeedsAttentionView {
  return {
    stockPending: empty,
    ownerPending: empty,
    qaFailed: empty,
    lifecycle: empty,
    rebuiltNotices: empty,
    ownerLedger: empty,
    stockTakedown: empty,
    unnotified: empty,
    factsChanged,
    total: factsChanged.rows.length,
  };
}

const tenants = [{ slug: SLUG, businessName: "Vandenberg Roofing" }];
const factsFor = async (slug: string) => (await loadProspect(slug, roots))?.facts ?? null;

describe("issue #239: an owner street save puts a rebuild task in the ops work queue", () => {
  it("lists nothing while the live version matches the facts, then a Facts changed, rebuild task after the save", async () => {
    const before = await seedNoStreet();
    const live = servedFrom(before.facts);
    const served = async () => live;

    expect((await factsChangedGroup(tenants, served, factsFor)).rows).toEqual([]);

    const result = await saveOwnerAddress(
      SLUG,
      { street: "412 Lakeshore Drive", accountId: ACCOUNT },
      {
        loadProspect: (s) => loadProspect(s, roots),
        saveProspect: (r) => saveProspect(r, roots),
        loadPack: async () => "trades_replacement",
        store: ledger,
        now: () => NOW,
      },
    );
    expect(result).toEqual({ ok: true });

    const group = await factsChangedGroup(tenants, served, factsFor);
    expect(group.rows).toHaveLength(1);
    expect(group.rows[0]).toMatchObject({ slug: SLUG, href: `/ops/prospects/${SLUG}` });
    expect(group.problem).toBeNull();

    const home = homeActions(viewWith(group), NOW);
    expect(home.rows.map((r) => [r.group, r.task, r.slug])).toEqual([["factsChanged", "Facts changed, rebuild", SLUG]]);

    const queue = workQueue({
      now: NOW,
      takedowns: [],
      openChangeRequests: [],
      doneChangeRequests: [],
      needsAttention: viewWith(group),
      names: new Map([[SLUG, "Vandenberg Roofing"]]),
      stages: new Map(),
    });
    const task = queue.tasks.find((t) => t.slug === SLUG);
    expect(task).toMatchObject({ task: "Facts changed, rebuild", owner: "operator", done: false });
  });

  it("clears once a rebuild serves a version built from the current facts", async () => {
    await seedNoStreet();
    await saveOwnerAddress(
      SLUG,
      { street: "412 Lakeshore Drive", accountId: ACCOUNT },
      { loadProspect: (s) => loadProspect(s, roots), saveProspect: (r) => saveProspect(r, roots), loadPack: async () => "trades_replacement", store: ledger, now: () => NOW },
    );
    const after = (await loadProspect(SLUG, roots))!;
    expect(after.facts.street).toBe("412 Lakeshore Drive");
    const rebuilt = servedFrom(after.facts);
    expect((await factsChangedGroup(tenants, async () => rebuilt, factsFor)).rows).toEqual([]);
  });

  it("skips a tenant with no live version, and names one whose read fails instead of hiding it", async () => {
    await seedNoStreet();
    expect((await factsChangedGroup(tenants, async () => null, factsFor)).rows).toEqual([]);
    const failed = await factsChangedGroup(
      tenants,
      async () => {
        throw new Error("read failed");
      },
      factsFor,
    );
    expect(failed.rows).toEqual([]);
    expect(failed.problem).toContain(SLUG);
  });
});
