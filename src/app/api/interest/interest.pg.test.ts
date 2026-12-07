import { afterAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { requireScratchOrAnnounceSkip, useScratchStack } from "@/app/_lib/testing/scratch-postgres";
import { listInterest } from "@/app/_lib/ops/interest";
import { POST } from "./route";

// Scratch Postgres: the interest route and the console's listing through the
// real adapter and 0007_interest_submissions. Skips loudly without a cluster.
const pinnedBackend = vi.hoisted(() => {
  const previous = process.env.DATA_BACKEND;
  process.env.DATA_BACKEND = "postgres";
  return previous;
});
afterAll(() => {
  if (pinnedBackend === undefined) delete process.env.DATA_BACKEND;
  else process.env.DATA_BACKEND = pinnedBackend;
});

// The route is retired (410) while /start is live; the flag is off here to prove the stored path.
vi.mock("@/app/_lib/intake/flag", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/_lib/intake/flag")>()),
  START_FORM_LIVE: false,
}));

const config = requireScratchOrAnnounceSkip("api/interest/interest.pg.test.ts");

function post(fields: Record<string, string>): NextRequest {
  return new NextRequest(new URL("http://customerready.app/api/interest"), {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields).toString(),
  });
}

describe.skipIf(!config)("scratch Postgres: interest_submissions (0007)", () => {
  const stack = useScratchStack(config);
  const roots = { prospectsRoot: "", sitesRoot: "", subscriptionsRoot: "", interestRoot: "/nonexistent", outboxRoot: "" };

  it("the route writes a row, and the console lists it newest first", async () => {
    expect((await POST(post({ businessName: "Older Co", email: "a@b.com", state: "MI" }))).status).toBe(303);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect((await POST(post({ businessName: "Vandenberg Roofing", email: "owner@vandenberg.example", city: "Grand Rapids", state: "MI" }))).status).toBe(303);

    const rows = await listInterest(roots);
    expect(rows.map((r) => [r.businessName, r.city])).toEqual([
      ["Vandenberg Roofing", "Grand Rapids"],
      ["Older Co", undefined],
    ]);
    expect(await stack().sql(`select count(*)::int as n from interest_submissions where city is null`)).toEqual([{ n: 1 }]);
  });

  it("is service-role only: anon and authenticated can neither read nor write", async () => {
    await POST(post({ businessName: "Acme", email: "a@b.com", state: "MI" }));
    await expect(stack().sqlAs("anon", `select * from interest_submissions;`)).rejects.toThrow(/permission denied/);
    await expect(stack().sqlAs("authenticated", `insert into interest_submissions (business_name, email) values ('x', 'y');`)).rejects.toThrow(
      /permission denied/,
    );
  });

  it("refuses a blank business name or email at the table, matching the route", async () => {
    await expect(stack().db.interest.insert({ businessName: "  ", email: "a@b.com", submittedAt: new Date().toISOString() })).rejects.toThrow();
    await expect(stack().db.interest.insert({ businessName: "Acme", email: " ", submittedAt: new Date().toISOString() })).rejects.toThrow();
  });
});
