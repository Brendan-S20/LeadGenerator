import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setProviders } from "@/lib/providers";
import { fakeModelProvider } from "@/lib/providers/models/fake";
import { fakeDb, type Db } from "@/lib/providers/db";
import type { SubscriptionFields, SubscriptionState } from "@/lib/providers/db/types";
import { parseFixtureProof } from "@/lib/pipeline/fixture-proof";
import { BusinessFacts, type ProofFeed } from "@/lib/schemas/site";
import { emptySubscription, overwriteSubscription } from "@/app/_lib/billing/store";
import { confirmationRows, filesAttestationStore, postgresAttestationStore } from "@/app/_lib/sites/attestations";
import { buildCandidate } from "@/app/_lib/sites/candidate";
import * as files from "@/app/_lib/sites/files";
import { factsDigest } from "@/app/_lib/sites/inputs";
import * as pg from "@/app/_lib/sites/postgres";
import type { StoredSite } from "@/app/_lib/sites/store";
import {
  filesFactsAuditSource,
  postgresFactsAuditSource,
  runFactsConfirmAudit,
  runFactsConfirmAuditCli,
  type FactsConfirmAuditReport,
} from "./facts-confirm-audit";

/**
 * KK23-F5a's count, READ ONLY, counts only. Proved twice over the same seven
 * tenants: the files backend (every file hashed and timed before and after)
 * and a fake Db behind a proxy that refuses and records every method that is
 * not a read. The output is held to counts and error class names.
 *
 * The tenants: a prospect (none); a claimed one; three active (one confirmed,
 * one not, one served without inputs); one past_due with nothing served; one
 * canceled whose record changed after its version was served.
 */

const VANDENBERG = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");
const T = {
  prospect: "fca-prospect",
  claimed: "fca-claimed",
  confirmed: "fca-active-confirmed",
  unconfirmed: "fca-active-unconfirmed",
  noInputs: "fca-active-noinputs",
  noSite: "fca-pastdue-nosite",
  drifted: "fca-canceled-drifted",
} as const;
const STATES: Record<string, SubscriptionState> = {
  [T.prospect]: "none",
  [T.claimed]: "claimed",
  [T.confirmed]: "active",
  [T.unconfirmed]: "active",
  [T.noInputs]: "active",
  [T.noSite]: "past_due",
  [T.drifted]: "canceled",
};
const SERVED = [T.prospect, T.claimed, T.confirmed, T.unconfirmed, T.noInputs, T.drifted];

let facts: BusinessFacts;
let proof: ProofFeed;
let site: StoredSite & { inputs: NonNullable<StoredSite["inputs"]> };
const drifted = () => ({ ...facts, hours: { ...facts.hours, sun: "by appointment" } });
const factsFor = (slug: string) => (slug === T.drifted ? drifted() : facts);
const siteFor = (slug: string): StoredSite => (slug === T.noInputs ? { pages: site.pages, generation: site.generation } : site);
const rowsFor = () => confirmationRows({ facts, factsVersion: factsDigest(facts), actor: "acct_x", wording: "wording" });

const fields = (state: SubscriptionState): SubscriptionFields => ({
  state,
  ownerEmail: state === "none" ? null : "owner@example.test",
  accountId: null,
  claimedAt: null,
  tier: null,
  startedAt: null,
  billingAnchorDay: null,
  currentPeriodEnd: null,
  canceledAt: null,
  publishedAt: null,
  activeSessionId: null,
  live: false,
});

beforeAll(async () => {
  setProviders({
    models: fakeModelProvider(VANDENBERG),
    places: null as never,
    gbp: null as never,
    domains: null as never,
    email: null as never,
    outbound: null as never,
  });
  facts = BusinessFacts.parse(JSON.parse(readFileSync(join(VANDENBERG, "facts.json"), "utf8")) as unknown);
  proof = parseFixtureProof(readFileSync(join(VANDENBERG, "proof.json"), "utf8"), join(VANDENBERG, "proof.json"));
  const built = await buildCandidate({ slug: "fca-site", record: { slug: "fca-site", facts, proof }, stockPort: null, channel: "fixture-replay", startedAt: new Date() });
  if (built.status !== "built") throw new Error("the vandenberg replay should build");
  site = built.site;
});

function expectTheSeven(report: FactsConfirmAuditReport): void {
  expect(report.tenants).toBe(7);
  expect(report.byState).toEqual({ none: 1, claimed: 1, active: 3, past_due: 1, canceled: 1 });
  expect(report.paid).toEqual({ confirmed: 1, unconfirmed: 1, noServedVersion: 1, servedWithoutInputs: 1, recordDiffersFromServed: 1 });
  expect(report.errors).toEqual({});
}

function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      const st = statSync(p);
      if (e.isDirectory()) {
        out[`${relative(dir, p)}/`] = `dir ${st.mtimeMs}`;
        walk(p);
      } else out[relative(dir, p)] = `${createHash("sha256").update(readFileSync(p)).digest("hex")} ${st.size} ${st.mtimeMs}`;
    }
  };
  walk(dir);
  return out;
}

describe("files backend", () => {
  let dir: string;
  let source: ReturnType<typeof filesFactsAuditSource>;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "northlight-facts-audit-"));
    const roots = { prospectsRoot: join(dir, "prospects"), sitesRoot: join(dir, "sites") };
    const subs = { subscriptionsRoot: join(dir, "subscriptions") };
    const attRoot = join(dir, "facts");
    mkdirSync(attRoot, { recursive: true });
    for (const slug of Object.values(T)) files.saveProspect({ slug, facts: factsFor(slug), proof }, roots);
    for (const slug of SERVED) files.writeStoredSite(slug, siteFor(slug), roots);
    for (const [slug, state] of Object.entries(STATES)) {
      if (state !== "none") await overwriteSubscription({ ...emptySubscription(slug), ...fields(state) }, subs);
    }
    await filesAttestationStore(attRoot).attestations.insertConfirmation(T.confirmed, rowsFor());
    source = filesFactsAuditSource(roots, subs, attRoot);
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("counts every state and every paid case, and leaves every byte and mtime as it was", async () => {
    const before = snapshot(dir);
    const report = await runFactsConfirmAudit(source);
    expect(snapshot(dir)).toEqual(before);
    expect(report.backend).toBe("files");
    expectTheSeven(report);
  });

  it("prints counts and class names only: no slug, id, name, address or copy", async () => {
    const out: string[] = [];
    const err: string[] = [];
    const code = await runFactsConfirmAuditCli([], { DATA_BACKEND: "files" }, { out: (l) => out.push(l), err: (l) => err.push(l) }, { source: () => source });
    expect(code).toBe(0);
    const all = [...out, ...err].join("\n");
    expect(out[0]).toContain("DATA_BACKEND read: files");
    expect(out.some((l) => /^ {2}with a confirmation of the served facts version\s+1$/.test(l))).toBe(true);
    expect(out.some((l) => /^ {2}without one\s+1$/.test(l))).toBe(true);
    expect(out.some((l) => /^ {2}with no served version\s+1$/.test(l))).toBe(true);
    const forbidden = [...Object.values(T), "fca-", facts.displayName, facts.legalName, facts.tenantId, facts.phone, "owner@example.test", "acct_x", "@", "http", factsDigest(facts).slice(0, 12)];
    for (const s of forbidden.filter((x): x is string => typeof x === "string" && x.length > 0)) expect(all, s).not.toContain(s);
  });

  it("refuses with exit 3 without DATA_BACKEND, and says what it read; exit 2 on any argument", async () => {
    const out: string[] = [];
    expect(await runFactsConfirmAuditCli([], {}, { out: (l) => out.push(l), err: () => {} }, { source: () => source })).toBe(3);
    expect(out[0]).toContain("(not set)");
    expect(await runFactsConfirmAuditCli([], { DATA_BACKEND: "sqlite" }, { out: () => {}, err: () => {} }, { source: () => source })).toBe(3);
    expect(await runFactsConfirmAuditCli(["--execute"], { DATA_BACKEND: "files" }, { out: () => {}, err: () => {} }, { source: () => source })).toBe(2);
  });
});

// ------------------------------------------------------------ postgres, fake Db

const READ_METHOD = /^(get|list|find|count)[A-Z]/;

function readOnlyDb(db: Db, log: { reads: string[]; writes: string[] }): Db {
  return new Proxy(db, {
    get(target, table, receiver) {
      const t: unknown = Reflect.get(target, table, receiver);
      if (t === null || typeof t !== "object") return t;
      return new Proxy(t as object, {
        get(tt, method) {
          const v: unknown = Reflect.get(tt, method);
          if (typeof v !== "function") return v;
          const name = `${String(table)}.${String(method)}`;
          if (READ_METHOD.test(String(method))) {
            return (...args: unknown[]) => {
              log.reads.push(name);
              return (v as (...a: unknown[]) => unknown).apply(tt, args);
            };
          }
          return () => {
            log.writes.push(name);
            return Promise.reject(new Error(`write refused in a read-only audit: ${name}`));
          };
        },
      });
    },
  });
}

describe("postgres backend over a fake Db that refuses every write", () => {
  it("reads through the proxy, attempts zero writes, changes no row, and counts the same seven", async () => {
    const raw = fakeDb();
    for (const slug of Object.values(T)) await pg.saveProspect(raw, { slug, facts: factsFor(slug), proof });
    for (const slug of SERVED) await pg.writeStoredSite(raw, slug, siteFor(slug));
    for (const [slug, state] of Object.entries(STATES)) if (state !== "none") await raw.subscriptions.upsert(slug, fields(state));
    const store = postgresAttestationStore(raw);
    if (!store) throw new Error("the fake Db carries the attestation tables");
    await store.attestations.insertConfirmation(T.confirmed, rowsFor());

    const countsBefore = raw.counts();
    const log = { reads: [] as string[], writes: [] as string[] };
    const report = await runFactsConfirmAudit(postgresFactsAuditSource(() => readOnlyDb(raw, log)));

    expect(log.writes).toEqual([]);
    expect(new Set(log.reads)).toEqual(new Set(["tenants.listForOps", "tenants.getBySlug", "subscriptions.getBySlug", "sites.getServed", "factAttestations.listBySlug"]));
    expect(raw.counts()).toEqual(countsBefore);
    expect(report.backend).toBe("postgres");
    expectTheSeven(report);
  });
});
