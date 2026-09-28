import { describe, expect, it } from "vitest";
import type { ServedSite } from "@/app/_lib/sites/store";
import { WITHDRAW_PARTNER_UNKNOWN, withdrawPartnerForConfirm, type WithdrawPartnerDeps } from "./withdraw-partner";

/**
 * The /ops/uploads withdraw confirm's partner line (docs/03 INV-14, "Ruling
 * 2026-09-27, half a before/after pair withdrawn", item 5): named when the
 * photo is a half of the served pair, nothing for any other photo, and a
 * could-not-tell line when the read fails, never a silent "no partner".
 */

const BEFORE = "11111111-1111-4111-8111-111111111111";
const AFTER = "22222222-2222-4222-8222-222222222222";
const CREW = "33333333-3333-4333-8333-333333333333";

const photo = (mediaId: string, slot: string) => ({ mediaId, slot, variants: { avif: {}, webp: {} }, width: 1600, height: 1000, alt: "x" });

function deps(withdrawnIds: string[] = [], served = true): WithdrawPartnerDeps {
  const row = (id: string) => ({ id, consentGrantId: "g1", reviewStatus: withdrawnIds.includes(id) ? "withdrawn" : "approved" });
  return {
    tables: () =>
      ({
        ownerMedia: { getById: async (_slug: string, id: string) => row(id) },
        sitePhotoGrants: { getById: async () => ({ id: "g1", revokedAt: null }) },
      }) as unknown as ReturnType<WithdrawPartnerDeps["tables"]>,
    readServed: async () =>
      served
        ? ({
            inputs: { ownerPhotos: { job_before: photo(BEFORE, "job_before"), job_after: photo(AFTER, "job_after"), crew: photo(CREW, "crew") } },
          } as unknown as ServedSite)
        : null,
  };
}

describe("withdrawPartnerForConfirm", () => {
  it("names the after, and says it stays approved, for a withdraw of the served before", async () => {
    const read = await withdrawPartnerForConfirm("alpha-roofing", BEFORE, deps());
    expect(read).toMatchObject({ kind: "partner", partner: { partner: AFTER, because: BEFORE, partnerHalf: "after" } });
    expect(read.kind === "partner" && read.line).toBe(
      `Its after photo, ${AFTER}, is the other half of the before and after pair on the site, so it comes off the site too. It stays approved: its grant and stored copy are kept, and it can go back up beside a new before photo of that job.`,
    );
  });

  it("names the before for a withdraw of the served after", async () => {
    expect(await withdrawPartnerForConfirm("alpha-roofing", AFTER, deps())).toMatchObject({ kind: "partner", partner: { partner: BEFORE, partnerHalf: "before" } });
  });

  it("nothing for a single, for nothing served, or when the partner is already asked down", async () => {
    expect(await withdrawPartnerForConfirm("alpha-roofing", CREW, deps())).toEqual({ kind: "none" });
    expect(await withdrawPartnerForConfirm("alpha-roofing", BEFORE, deps([], false))).toEqual({ kind: "none" });
    expect(await withdrawPartnerForConfirm("alpha-roofing", BEFORE, deps([AFTER]))).toEqual({ kind: "none" });
  });

  it("a read that throws is unknown, and the page's line says so", async () => {
    const failing: WithdrawPartnerDeps = { ...deps(), readServed: async () => Promise.reject(new Error("down")) };
    expect(await withdrawPartnerForConfirm("alpha-roofing", BEFORE, failing)).toEqual({ kind: "unknown" });
    expect(WITHDRAW_PARTNER_UNKNOWN).toContain("stays approved");
  });
});
