/**
 * `postgresLifecycleLedger` against a scripted PostgREST: the real supabase-js
 * client with `fetch` injected, so nothing leaves the process. Pins the one
 * read the console's lifecycle needs from `ops_audit` (ADR-0025; INV-28 L4,
 * L5, L6, L8): the columns, the filters, the order, the paging, and that a
 * malformed argument sends nothing. `ops-accounts.pg.test.ts` proves the same
 * reader against 0014 on scratch Postgres.
 */

import { describe, expect, it } from "vitest";
import { createDbClient } from "./client";
import { DbError } from "./errors";
import type { DbLogRecord } from "./log";
import { postgresLifecycleLedger } from "./ops-accounts-postgres";

const ENV = { SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "sb_secret_test_only_0123456789" };

interface Req {
  method: string;
  table: string;
  params: URLSearchParams;
  range: string | null;
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function harness(handler: (req: Req, n: number) => Response) {
  const requests: Req[] = [];
  const logs: DbLogRecord[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    const req: Req = { method: (init?.method ?? "GET").toUpperCase(), table: url.pathname.replace("/rest/v1/", ""), params: url.searchParams, range: headers.get("range") };
    requests.push(req);
    return handler(req, requests.length);
  }) as typeof fetch;
  const client = createDbClient({ env: ENV, fetchImpl, logger: (r) => logs.push(r), sleep: async () => undefined, maxAttempts: 2 });
  const ledger = postgresLifecycleLedger({ client, logger: (r) => logs.push(r) });
  return { ledger, requests, logs };
}

const row = (at: string, over: Record<string, unknown> = {}) => ({ action: "subscription.pause", target: "alpha-drains", detail: { kind: "pause" }, at, ...over });

describe("postgresLifecycleLedger: request shape", () => {
  it("one GET of action, target, detail and at; in the actions, at or after since, for the target, oldest first then id", async () => {
    const { ledger, requests } = harness(() => json([row("2026-09-27T10:00:00.123456+00:00")]));
    const rows = await ledger.list({
      actions: ["subscription.pause", "subscription.cancel", "subscription.pause"],
      target: "alpha-drains",
      since: new Date("2026-09-26T10:00:00.000Z"),
    });
    expect(rows).toEqual([{ action: "subscription.pause", target: "alpha-drains", detail: { kind: "pause" }, at: "2026-09-27T10:00:00.123Z" }]);
    expect(requests).toHaveLength(1);
    const get = requests[0]!;
    expect(get.method).toBe("GET");
    expect(get.table).toBe("ops_audit");
    expect(get.params.get("select")).toBe("action,target,detail,at");
    // Duplicates collapse; no operator id is ever selected.
    expect(get.params.get("action")).toBe("in.(subscription.pause,subscription.cancel)");
    expect(get.params.get("at")).toBe("gte.2026-09-26T10:00:00.000Z");
    expect(get.params.get("target")).toBe("eq.alpha-drains");
    expect(get.params.get("order")).toBe("at.asc,id.asc");
    expect(get.params.get("offset")).toBe("0");
    expect(get.params.get("limit")).toBe("1000");
  });

  it("without a target, no target filter: the needs-attention read spans tenants", async () => {
    const { ledger, requests } = harness(() => json([]));
    await ledger.list({ actions: ["subscription.notice"], since: new Date(0) });
    expect(requests[0]!.params.has("target")).toBe(false);
  });

  it("reads every page: a full page asks for the next, a short one stops", async () => {
    const page = (n: number, from: number) => Array.from({ length: n }, (_, i) => row(new Date(Date.UTC(2026, 8, 1, 0, 0, from + i)).toISOString()));
    const { ledger, requests } = harness((req) => (req.params.get("offset") === "0" ? json(page(1000, 0)) : json(page(3, 1000))));
    const rows = await ledger.list({ actions: ["subscription.pause"], since: new Date(0) });
    expect(rows).toHaveLength(1003);
    expect(requests.map((r) => r.params.get("offset"))).toEqual(["0", "1000"]);
  });

  it("a detail that is not a jsonb object reads as null; a row with an unexpected shape is malformed_response", async () => {
    const detailArray = harness(() => json([row("2026-09-27T10:00:00Z", { detail: ["x"] }), row("2026-09-27T11:00:00Z", { detail: "text" })]));
    expect((await detailArray.ledger.list({ actions: ["subscription.pause"], since: new Date(0) })).map((r) => r.detail)).toEqual([null, null]);
    const bad = harness(() => json([{ action: "subscription.pause", at: "never" }]));
    await expect(bad.ledger.list({ actions: ["subscription.pause"], since: new Date(0) })).rejects.toMatchObject({ kind: "malformed_response" });
  });

  it("empty actions reads nothing; a malformed argument is invalid_request and sends nothing", async () => {
    const { ledger, requests } = harness(() => json([]));
    expect(await ledger.list({ actions: [], since: new Date(0) })).toEqual([]);
    for (const input of [
      { actions: ["subscription.pause"], since: new Date(Number.NaN) },
      { actions: ["subscription.pause"], since: "2026-09-27" as never },
      { actions: [" "], since: new Date(0) },
      { actions: "subscription.pause" as never, since: new Date(0) },
      { actions: ["subscription.pause"], target: "", since: new Date(0) },
    ]) {
      const error = await ledger.list(input).then(
        () => null,
        (e: unknown) => e,
      );
      expect(error, JSON.stringify(input)).toBeInstanceOf(DbError);
      expect((error as DbError).kind).toBe("invalid_request");
    }
    expect(requests).toHaveLength(0);
  });

  it("a 503 is retried (a GET is repeat safe); the log carries the op, never a row value", async () => {
    let n = 0;
    const { ledger, requests, logs } = harness(() => (++n === 1 ? json({ message: "unavailable" }, 503) : json([row("2026-09-27T10:00:00Z", { detail: { owner: "owner@alpha.example" } })])));
    await ledger.list({ actions: ["subscription.pause"], since: new Date(0) });
    expect(requests).toHaveLength(2);
    expect(logs.some((l) => l.op === "opsAudit.list")).toBe(true);
    expect(JSON.stringify(logs)).not.toContain("owner@alpha.example");
    expect(JSON.stringify(logs)).not.toContain("alpha-drains");
  });
});
