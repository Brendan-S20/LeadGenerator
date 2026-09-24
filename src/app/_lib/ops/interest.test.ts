import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { listInterest } from "./interest";
import { TEST_BACKEND } from "@/app/_lib/testing/store-backend";
import { makeOpsFixture, writeInterest, type OpsFixture } from "./testing";

let fixture: OpsFixture;

beforeEach(async () => {
  fixture = makeOpsFixture();
});

afterEach(() => {
  fixture.cleanup();
});

describe("listInterest", () => {
  it("is empty, not an error, before the first submission", async () => {
    expect(await listInterest(fixture.roots)).toEqual([]);
  });

  it("returns submissions newest first", async () => {
    await writeInterest(fixture.roots, {
      businessName: "Oldest",
      email: "a@example.com",
      submittedAt: "2026-09-20T10:00:00.000Z",
    });
    await writeInterest(fixture.roots, {
      businessName: "Newest",
      email: "c@example.com",
      city: "Ferndale",
      submittedAt: "2026-09-22T10:00:00.000Z",
    });
    await writeInterest(fixture.roots, {
      businessName: "Middle",
      email: "b@example.com",
      submittedAt: "2026-09-21T10:00:00.000Z",
    });

    expect((await listInterest(fixture.roots)).map((r) => r.businessName)).toEqual(["Newest", "Middle", "Oldest"]);
  });

  it("keeps the optional city and the file name", async () => {
    await writeInterest(fixture.roots, {
      businessName: "With City",
      email: "a@example.com",
      city: "Royal Oak",
      submittedAt: "2026-09-22T10:00:00.000Z",
    });
    await writeInterest(fixture.roots, {
      businessName: "No City",
      email: "b@example.com",
      submittedAt: "2026-09-21T10:00:00.000Z",
    });

    const rows = await listInterest(fixture.roots);
    expect(rows[0]?.city).toBe("Royal Oak");
    expect(rows[1]?.city).toBeUndefined();
    // The record's identity: its file name, or its row id in postgres mode.
    expect(rows[0]?.file).toMatch(TEST_BACKEND === "files" ? /\.json$/ : /^[0-9a-f-]{36}$/);
  });

  // Files only: a row in interest_submissions cannot be unparseable.
  it.runIf(TEST_BACKEND === "files")("lists an unreadable file rather than dropping it silently", async () => {
    await writeInterest(fixture.roots, {
      businessName: "Fine",
      email: "a@example.com",
      submittedAt: "2026-09-22T10:00:00.000Z",
    });
    writeFileSync(join(fixture.roots.interestRoot, "2026-09-23-broken.json"), "{ not json", "utf8");

    const rows = await listInterest(fixture.roots);
    expect(rows).toHaveLength(2);
    expect(rows.some((r) => r.error !== null)).toBe(true);
  });
});
