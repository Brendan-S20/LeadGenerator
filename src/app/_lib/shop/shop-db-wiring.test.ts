import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { stripeSignatureHeader } from "@/lib/providers/billing";
import { POST as CONNECT_WEBHOOK } from "@/app/api/shop/stripe-connect/route";
import { GET as SCRUB_CRON } from "@/app/api/cron/shop-buyer-scrub/route";
import { appCatalogStore } from "./catalog-wiring";
import { ownerFilesByLead } from "./custom-order-owner";
import { appCustomOrderFileStore } from "./custom-order-wiring";
import { appOrderStore, appSettingsStore } from "./orders-wiring";
import { appConnectStore } from "./wiring";

/**
 * The shop's database stores exist only with SHOP_ENABLED on. With it off no
 * page request names a shop table. Two exceptions: the buyer scrub, so stored
 * buyer details still come out, and a signed webhook, so money is recorded. Every request is recorded;
 * none leaves the process.
 */

const SECRET = "whsec_test_connect_endpoint_secret";
const SHOP_TABLES = /shop_|site_lead_files|stripe_connect/;
const STORES = [appConnectStore, appCatalogStore, appSettingsStore, appOrderStore, appCustomOrderFileStore];

let requests: string[] = [];

beforeEach(() => {
  requests = [];
  vi.stubEnv("DATA_BACKEND", "postgres");
  vi.stubEnv("SUPABASE_URL", "http://127.0.0.1:9");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "sb_secret_test_only_not_a_key");
  vi.stubEnv("STRIPE_CONNECT_WEBHOOK_SECRET", SECRET);
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", "whsec_test_platform_endpoint_secret");
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    requests.push(String(input instanceof Request ? input.url : input));
    return new Response("[]", { status: 200, headers: { "content-type": "application/json" } });
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function signed(type: string, object: Record<string, unknown>): NextRequest {
  const body = JSON.stringify({ id: "evt_1TESTwiring", object: "event", type, account: "acct_1TESTwiring", livemode: false, created: Math.floor(Date.now() / 1000), data: { object } });
  const signature = stripeSignatureHeader(body, SECRET, Math.floor(Date.now() / 1000));
  return new NextRequest("http://localhost/api/shop/stripe-connect", { method: "POST", body, headers: { "stripe-signature": signature } });
}

describe("shop database wiring", () => {
  for (const [name, value] of [["unset", undefined], ["false", "false"], ["TRUE", "TRUE"]] as const) {
    it(`has no store and names no shop table with SHOP_ENABLED ${name}`, async () => {
      vi.stubEnv("SHOP_ENABLED", value);
      for (const store of STORES) expect(store()).toBeNull();
      expect(await ownerFilesByLead("maple-court-tees")).toBeNull();
      const unsigned = await CONNECT_WEBHOOK(new NextRequest("http://localhost/api/shop/stripe-connect", { method: "POST", body: "{}" }));
      expect(unsigned.status).toBe(400);
      expect(requests.filter((url) => SHOP_TABLES.test(url))).toEqual([]);
    });
  }

  it("records a signed webhook event with SHOP_ENABLED off", async () => {
    vi.stubEnv("SHOP_ENABLED", undefined);
    const res = await CONNECT_WEBHOOK(signed("account.application.deauthorized", { id: "ca_1TEST", object: "application" }));
    expect(res.status).toBe(200);
    expect(requests.some((url) => url.includes("stripe_connect"))).toBe(true);
  });

  const scrubCron = () => SCRUB_CRON(new NextRequest("http://localhost/api/cron/shop-buyer-scrub", { headers: { authorization: "Bearer cron_test_secret" } }));

  it("still scrubs a stored order past its date with SHOP_ENABLED off", async () => {
    vi.stubEnv("SHOP_ENABLED", undefined);
    vi.stubEnv("CRON_SECRET", "cron_test_secret");
    let due = [{ id: "22222222-2222-4222-8222-222222222222" }];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const url = String(input instanceof Request ? input.url : input);
      requests.push(url);
      let body: unknown = [];
      if (url.includes("/rpc/shop_scrub_order_buyer")) {
        body = "scrubbed";
        due = [];
      } else if (url.includes("/shop_orders")) body = due;
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    });
    const res = await scrubCron();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "scrubbed", scrubbed: 1, shortened: 0, pastPurge: 0, overdue: 0 });
    expect(requests.some((url) => url.includes("/rpc/shop_scrub_order_buyer"))).toBe(true);
  });

  it("is a clean 200 with SHOP_ENABLED off and no orders", async () => {
    vi.stubEnv("SHOP_ENABLED", undefined);
    vi.stubEnv("CRON_SECRET", "cron_test_secret");
    const res = await scrubCron();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "scrubbed", scrubbed: 0, shortened: 0, pastPurge: 0, overdue: 0 });
  });

  it("has all five database stores with SHOP_ENABLED on, and they read the shop tables", async () => {
    vi.stubEnv("SHOP_ENABLED", "true");
    for (const store of STORES) expect(store()).not.toBeNull();
    await appOrderStore()!.scrubCounts(new Date(), 7);
    await appConnectStore()!.all();
    expect(requests.some((url) => SHOP_TABLES.test(url))).toBe(true);
  });

  it("builds the database stores nowhere but the wiring files", () => {
    const src = path.resolve(__dirname, "../../..");
    const builders = /postgres(Connect|Catalog|Settings|Order|CustomOrderFile)Store\(/;
    const users = (readdirSync(src, { recursive: true }) as string[])
      .filter((f) => /\.tsx?$/.test(f) && !/\.(test|isolation)\.|providers\/db\//.test(f))
      .filter((f) => builders.test(readFileSync(path.join(src, f), "utf8")))
      .map((f) => path.basename(f))
      .sort();
    expect(users).toEqual(["catalog-wiring.ts", "custom-order-wiring.ts", "orders-wiring.ts", "wiring.ts"]);
  });
});
