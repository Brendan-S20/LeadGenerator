import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { setProviders } from "@/lib/providers";
import { fakeModelProvider } from "@/lib/providers/models/fake";
import type { ModelProvider } from "@/lib/providers/types";
import { BusinessFacts } from "@/lib/schemas/site";
import { parseFixtureProof } from "@/lib/pipeline/fixture-proof";
import { useStoreBackend } from "@/app/_lib/testing/store-backend";
import { GET } from "@/app/site/[[...path]]/route";
import { keepAliveAfterResponse, requestSite } from "./generate";
import { readStoredSite, saveProspect, type StoreRoots } from "./store";

/**
 * docs/03 INV-14, condition GP4a. A request that answers `pending` returns
 * before its generation settles; the generation is handed to Next's `after()`
 * so a serverless host keeps the write and the owner photo promote alive past
 * the response. The handed promise never rejects, so a generation that throws
 * after the response is a log line, never an error response and never an
 * unhandled rejection (vitest fails the run on one). Not skippable.
 */

const hoisted = vi.hoisted(() => ({
  afterCalls: [] as unknown[],
  afterImpl: null as null | ((task: unknown) => void),
  failWrite: false,
}));

vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>();
  return {
    ...actual,
    after: (task: unknown) => {
      hoisted.afterCalls.push(task);
      if (hoisted.afterImpl) hoisted.afterImpl(task);
    },
  };
});

vi.mock("./store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./store")>();
  return {
    ...actual,
    writeFailure: (...args: Parameters<typeof actual.writeFailure>) =>
      hoisted.failWrite ? Promise.reject(new RangeError("simulated store outage")) : actual.writeFailure(...args),
  };
});

const VANDENBERG = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");

let dir: string;
let roots: StoreRoots;

useStoreBackend();

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "customerready-keepalive-"));
  roots = { prospectsRoot: join(dir, "prospects"), sitesRoot: join(dir, "sites") };
  process.env.NORTHLIGHT_PROSPECTS_DIR = roots.prospectsRoot;
  process.env.NORTHLIGHT_SITES_DIR = roots.sitesRoot;
  hoisted.afterCalls.length = 0;
  hoisted.afterImpl = null;
  hoisted.failWrite = false;
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
  delete process.env.NORTHLIGHT_PROSPECTS_DIR;
  delete process.env.NORTHLIGHT_SITES_DIR;
});

async function seed(slug: string): Promise<void> {
  const facts = BusinessFacts.parse(JSON.parse(readFileSync(join(VANDENBERG, "facts.json"), "utf8")) as unknown);
  const proofFile = join(VANDENBERG, "proof.json");
  const proof = existsSync(proofFile) ? parseFixtureProof(readFileSync(proofFile, "utf8"), proofFile) : undefined;
  await saveProspect(proof ? { slug, facts, proof } : { slug, facts }, roots);
}

/** The fixture provider, each call delayed; `throwAfter` makes every call throw once the delay has passed. */
function provider(delayMs: number, throwAfter = false): void {
  const inner = fakeModelProvider(VANDENBERG);
  const models: ModelProvider = {
    async structured(args) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      if (throwAfter) throw new Error("simulated provider outage");
      return inner.structured(args);
    },
  };
  setProviders({
    models,
    places: null as never,
    gbp: null as never,
    domains: null as never,
    email: null as never,
    outbound: null as never,
  });
}

describe("GP4a: a pending answer hands its generation to keepAlive", () => {
  it("pending: the generation is handed over once, and the handed promise settles only after the site is stored", async () => {
    await seed("keepalive-roofing");
    provider(40);
    const handed: Promise<void>[] = [];
    const outcome = await requestSite("keepalive-roofing", { roots, timeoutMs: 10, ownerPhotos: null, keepAlive: (p) => handed.push(p) });
    expect(outcome.status).toBe("pending");
    expect(handed).toHaveLength(1);
    expect(await readStoredSite("keepalive-roofing", roots)).toBeNull();
    await expect(handed[0]).resolves.toBeUndefined();
    expect(await readStoredSite("keepalive-roofing", roots)).not.toBeNull();
  }, 20_000);

  it("ready inside the wait: nothing is handed over, because nothing is left running", async () => {
    await seed("keepalive-ready");
    provider(0);
    const handed: Promise<void>[] = [];
    const outcome = await requestSite("keepalive-ready", { roots, timeoutMs: 15_000, ownerPhotos: null, keepAlive: (p) => handed.push(p) });
    expect(outcome.status).toBe("ready");
    expect(handed).toHaveLength(0);
  }, 20_000);

  it("a generation that throws after the response: pending was answered, the handed promise resolves, one line names the slug and class only", async () => {
    await seed("keepalive-throws");
    provider(40, true);
    hoisted.failWrite = true; // the catch's writeFailure throws, so the generation's promise rejects
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const handed: Promise<void>[] = [];
    const outcome = await requestSite("keepalive-throws", { roots, timeoutMs: 10, ownerPhotos: null, keepAlive: (p) => handed.push(p) });
    expect(outcome).toEqual({ status: "pending" });
    await expect(handed[0]).resolves.toBeUndefined();
    const lines = errors.mock.calls.map((c) => String(c[0]));
    expect(lines).toEqual(["[generate] keepalive-throws: generation threw after the response (RangeError)"]);
    expect(lines.join(" ")).not.toContain("simulated");
  }, 20_000);

  it("the default is Next's after(): requestSite with no keepAlive hands the promise to after", async () => {
    await seed("keepalive-default");
    provider(40);
    const outcome = await requestSite("keepalive-default", { roots, timeoutMs: 10, ownerPhotos: null });
    expect(outcome.status).toBe("pending");
    expect(hoisted.afterCalls).toHaveLength(1);
    const task = hoisted.afterCalls[0] as Promise<void>;
    expect(typeof task.then).toBe("function");
    await expect(task).resolves.toBeUndefined();
    expect(await readStoredSite("keepalive-default", roots)).not.toBeNull();
  }, 20_000);

  it("outside a request scope after() throws E468: silent and unchanged; any other refusal is logged, never thrown", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    hoisted.afterImpl = () => {
      throw Object.assign(new Error("`after` was called outside a request scope."), { __NEXT_ERROR_CODE: "E468" });
    };
    expect(() => keepAliveAfterResponse(Promise.resolve())).not.toThrow();
    expect(errors).not.toHaveBeenCalled();
    hoisted.afterImpl = () => {
      throw Object.assign(new Error("waitUntil is not available"), { __NEXT_ERROR_CODE: "E91" });
    };
    expect(() => keepAliveAfterResponse(Promise.resolve())).not.toThrow();
    expect(errors.mock.calls.map((c) => String(c[0]))).toEqual(["[generate] after() refused the in-flight generation (Error)"]);
  });
});

describe("GP4a: the tenant site route (the preview visit)", () => {
  it("answers the 200 pending page, hands the generation to after(), and a later throw never becomes an error response", async () => {
    await seed("keepalive-route");
    provider(3000, true); // past the route's 2.5 second wait, then throws
    hoisted.failWrite = true;
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const host = "keepalive-route.customerready.app";
    const headers = new Headers({ host, "x-northlight-host": host, "x-northlight-slug": "keepalive-route" });
    const res = await GET(new NextRequest(new URL(`http://${host}/`), { headers }), { params: Promise.resolve({}) });
    expect(res.status).toBe(200);
    expect(hoisted.afterCalls).toHaveLength(1);
    await expect(hoisted.afterCalls[0] as Promise<void>).resolves.toBeUndefined();
    expect(errors.mock.calls.map((c) => String(c[0]))).toEqual([
      "[generate] keepalive-route: generation threw after the response (RangeError)",
    ]);
  }, 30_000);
});
