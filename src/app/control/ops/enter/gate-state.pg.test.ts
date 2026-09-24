import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { requireScratchOrAnnounceSkip, useScratchStack } from "@/app/_lib/testing/scratch-postgres";
import { OPS_SESSION_COOKIE } from "@/app/_lib/ops/gate";
import { POST } from "./route";

// Scratch Postgres: INV-28 clause 4's cap against migration 0009's
// `ops_signin_failures`, through the real route, the real adapter and
// PostgREST. See src/app/_lib/testing/scratch-postgres.ts. Skips loudly
// without a cluster. The stack's reset does not know this table, so each
// test empties it itself.
const pinned = vi.hoisted(() => {
  const previous = { backend: process.env.DATA_BACKEND, token: process.env.OPS_TOKEN };
  process.env.DATA_BACKEND = "postgres";
  return previous;
});
afterAll(() => {
  if (pinned.backend === undefined) delete process.env.DATA_BACKEND;
  else process.env.DATA_BACKEND = pinned.backend;
  if (pinned.token === undefined) delete process.env.OPS_TOKEN;
  else process.env.OPS_TOKEN = pinned.token;
});

const PASSPHRASE = "birch kettle, north window at 7";
const config = requireScratchOrAnnounceSkip("control/ops/enter/gate-state.pg.test.ts");

function postReq(passphrase: string): NextRequest {
  return new NextRequest("http://localhost/control/ops/enter", {
    method: "POST",
    body: new URLSearchParams({ passphrase }).toString(),
    headers: { host: "localhost:3000", "content-type": "application/x-www-form-urlencoded" },
  });
}

const signedIn = (res: Response) => res.headers.getSetCookie().some((c) => c.startsWith(`${OPS_SESSION_COOKIE}=`));

describe.skipIf(!config)("scratch Postgres: ops_signin_failures (0009) and the sign-in cap", () => {
  const stack = useScratchStack(config);

  beforeEach(async () => {
    process.env.OPS_TOKEN = PASSPHRASE;
    await stack().sqlAs("postgres", "delete from ops_signin_failures;");
  });

  const count = async () => (await stack().sql<{ n: number }>("select count(*)::int as n from ops_signin_failures"))[0]?.n;

  it("has exactly the two columns clause 5 names, RLS on with no policies", async () => {
    const columns = await stack().sql<{ column_name: string }>(
      "select column_name from information_schema.columns where table_name = 'ops_signin_failures' order by ordinal_position",
    );
    expect(columns.map((c) => c.column_name)).toEqual(["id", "failed_at"]);
    const [rls] = await stack().sql<{ on: boolean; policies: number }>(
      "select relrowsecurity as on, (select count(*)::int from pg_policies where tablename = 'ops_signin_failures') as policies from pg_class where relname = 'ops_signin_failures'",
    );
    expect(rls).toEqual({ on: true, policies: 0 });
  });

  it("anon and authenticated can do nothing; service_role cannot update or truncate", async () => {
    await expect(stack().sqlAs("anon", "select count(*) from ops_signin_failures;")).rejects.toThrow();
    await expect(stack().sqlAs("authenticated", "insert into ops_signin_failures default values;")).rejects.toThrow();
    await expect(stack().sqlAs("service_role", "update ops_signin_failures set failed_at = now();")).rejects.toThrow();
    await expect(stack().sqlAs("service_role", "truncate ops_signin_failures;")).rejects.toThrow();
  });

  it("a failure writes one row of defaults; a success writes none", async () => {
    const failed = await POST(postReq("wrong, and long enough to be a guess"));
    expect(signedIn(failed)).toBe(false);
    expect(await count()).toBe(1);

    const ok = await POST(postReq(PASSPHRASE));
    expect(ok.status).toBe(303);
    expect(signedIn(ok)).toBe(true);
    expect(await count()).toBe(1);
  });

  it("at 100 rows in 24 hours the correct passphrase is refused and nothing is written", async () => {
    await stack().sqlAs("postgres", "insert into ops_signin_failures (failed_at) select now() - (g || ' minutes')::interval from generate_series(1, 100) g;");
    const res = await POST(postReq(PASSPHRASE));
    expect(res.status).toBe(200);
    expect(signedIn(res)).toBe(false);
    expect(await count()).toBe(100);
  });

  it("rows older than 24 hours stop counting and are swept", async () => {
    await stack().sqlAs("postgres", "insert into ops_signin_failures (failed_at) select now() - interval '25 hours' - (g || ' minutes')::interval from generate_series(1, 150) g;");
    const res = await POST(postReq(PASSPHRASE));
    expect(res.status).toBe(303);
    expect(await count()).toBe(0);
  });
});
