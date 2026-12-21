import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { expect, vi } from "vitest";
import { INDEXABLE_HEADER } from "@/middleware";
import { buildCandidate } from "@/app/_lib/sites/candidate";
import { readServedSite, saveProspect } from "@/app/_lib/sites/store";
import { overwriteSubscription } from "@/app/_lib/billing/store";
import { publishSite } from "@/app/_lib/publish/publish";
import { confirmReview } from "@/app/_lib/publish/review";
import { activePlan } from "@/app/_lib/publish/testing";
import { approveIndexing } from "@/app/_lib/indexing/approve";
import { installMemoryTakedownRequestsForTests } from "@/app/_lib/takedown/memory";
import { setProviders } from "@/lib/providers";
import { fakeModelProvider } from "@/lib/providers/models/fake";
import { BusinessFacts, type TownEvidence } from "@/lib/schemas/site";
import { GET } from "./route";

/**
 * Shared setup for the auto repair end to end tests (issue #487): one made-up
 * auto repair tenant, taken through save, build, review, publish and approval
 * in a temp dir, then read back through the site route. No hosted database, no
 * live key, no real business. The shop's copy is the Thornquay replay's, so
 * the tenant's slug is its own non-sample slug and its facts differ from the
 * sample's only by what a tenant sets.
 */

export const THORNQUAY = join(process.cwd(), "src/lib/pipeline/__fixtures__/thornquay-auto-repair");
export const AT = new Date("2026-11-10T20:00:00.000Z");
export const TOWN = "Allen Park";
export const TOWN_PATH = "/areas/allen-park";
export const HOURS = { mon: "7:30-18:00", tue: "7:30-18:00", wed: "7:30-18:00", thu: "7:30-18:00", fri: "7:30-18:00", sat: "8:00-13:00", sun: "closed" };
const DIRS = ["NORTHLIGHT_PROSPECTS_DIR", "NORTHLIGHT_SITES_DIR", "NORTHLIGHT_SUBSCRIPTIONS_DIR", "NORTHLIGHT_PUBLISH_DIR", "NORTHLIGHT_INDEXING_DIR"] as const;

/**
 * The publish gate refuses a tenant whose copy is a fixture's (#439), so the
 * replay's long sentences are reworded the same way in the facts and in the
 * pages: one word added at the end of each sentence, so a leading number or term the pages quote stays as it was. The tenant keeps the
 * facts the pages quote, and shares no 40 character sentence with the sample.
 */
function reword(text: string): string {
  return text
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => (sentence.length >= 30 ? sentence.replace(/([.!?]?)$/, " here$1") : sentence))
    .join(" ");
}
export function freshCopy<T>(value: T): T {
  if (typeof value === "string") return (value.length >= 30 && value.includes(" ") ? reword(value) : value) as T;
  if (Array.isArray(value)) return value.map((v) => freshCopy(v)) as T;
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, freshCopy(v)])) as T;
  return value;
}

export const townEvidence = (): TownEvidence => ({
  town: TOWN,
  job: "We replaced the front pads and rotors on a work truck. We road tested it before it left the lot.",
  detail: "Many cars here sit outside through the winter. We check the brake lines for rust on every visit.",
  review: { author: "Marcus T.", body: "Hana sent photos of the worn pads before anything was done, and the price matched the estimate.", rating: 5 },
});

export function autoRepairFacts(patch: Partial<BusinessFacts> = {}): BusinessFacts {
  const raw = JSON.parse(readFileSync(join(THORNQUAY, "facts.json"), "utf8")) as Record<string, unknown>;
  delete raw.sample;
  const fresh = freshCopy(raw) as { services: Array<{ name: string }> };
  // The replay lists "Check engine light diagnosis" first, a name no trade rule reads as auto repair; Brakes first does.
  const services = [...fresh.services].sort((a, b) => Number(b.name === "Brakes") - Number(a.name === "Brakes"));
  return BusinessFacts.parse({ ...fresh, services, hours: HOURS, townEvidence: [townEvidence()], ...patch });
}

export function setupDirs(): string {
  const dir = mkdtempSync(join(tmpdir(), "northlight-auto-e2e-"));
  for (const k of DIRS) process.env[k] = join(dir, k);
  process.env.PREVIEW_SHARE_SECRET = "0123456789abcdef0123456789abcdef";
  installMemoryTakedownRequestsForTests(null);
  const replay = fakeModelProvider(THORNQUAY);
  const models = { ...replay, structured: ((args: Parameters<typeof replay.structured>[0]) => replay.structured({ ...args, parse: (raw: unknown) => args.parse(freshCopy(raw)) })) as typeof replay.structured };
  setProviders({ models, places: null as never, gbp: null as never, domains: null as never, email: null as never, outbound: null as never });
  return dir;
}

export function teardownDirs(dir: string): void {
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
  for (const k of [...DIRS, "PREVIEW_SHARE_SECRET"]) delete process.env[k];
  installMemoryTakedownRequestsForTests(null);
}

const params = (path: string) => ({ params: Promise.resolve({ path: path === "/" ? undefined : path.slice(1).split("/") }) });

/** One request to a tenant's site as the public (published, indexable) or as a preview. */
export function request(slug: string, path: string, mode: "published" | "preview" = "published"): Promise<Response> {
  const host = `${slug}.customerready.app`;
  const headers = new Headers({ host, "x-northlight-host": host, "x-northlight-slug": slug });
  if (mode === "published") headers.set(INDEXABLE_HEADER, "1");
  return GET(new NextRequest(new URL(`http://${host}${path}`), { headers }), params(path));
}

/** Save, build (the first preview request), confirm, publish and approve one auto repair tenant. */
export async function seedAutoRepair(slug: string, facts: BusinessFacts, opts: { publish?: boolean } = {}): Promise<void> {
  await overwriteSubscription(activePlan(slug, { tier: "growth" }));
  await saveProspect({ slug, facts });
  const first = await request(slug, "/", "preview");
  if (first.status !== 200 || !(await readServedSite(slug))) {
    const built = await buildCandidate({ slug, record: { slug, facts }, stockPort: null, channel: "fixture-replay", startedAt: AT });
    throw new Error(`no site after the first request (${first.status}): ${JSON.stringify(built).slice(0, 1800)}`);
  }
  if (opts.publish === false) return;
  expect(await confirmReview(slug, { accountId: "acct_alpha", email: "owner@alpha.example" }, { now: () => AT })).toBe("recorded");
  const out = await publishSite(slug, "owner:acct_alpha", { live: true, factsGate: async () => ({ kind: "off" }), pause: async () => null, now: () => AT });
  expect(out.ok ? "published" : JSON.stringify(out).slice(0, 1500)).toBe("published");
  await approveIndexing(slug, "operator:op_1");
}

/** A Monday in December 2026 in Detroit (UTC-5): the clock the open now line reads. */
export const detroit = (hhmm: string, day = "2026-12-21"): Date => new Date(`${day}T${hhmm}:00-05:00`);
export function setClock(now: Date): void {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
}
