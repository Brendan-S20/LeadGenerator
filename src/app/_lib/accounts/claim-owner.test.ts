import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadSubscription } from "@/app/_lib/billing/store";
import { ensureTenant, useStoreBackend } from "@/app/_lib/testing/store-backend";
import { claimOwnerIfUnowned, OWNER_LEASE_BUCKET_SECONDS, ownerLeaseStoreFor } from "./claim-owner";
import { getOrCreateAccount } from "./store";

/**
 * The owner email is written once, by the magic link, conditional on it
 * still being null (security review 2026-09-28, H1). Either backend.
 */

useStoreBackend();

let dir: string;
const SLUG = "vandenberg-roofing";

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "customerready-owner-"));
  process.env.NORTHLIGHT_ACCOUNTS_DIR = join(dir, "accounts");
  process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR = join(dir, "subscriptions");
  await ensureTenant(SLUG);
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  delete process.env.NORTHLIGHT_ACCOUNTS_DIR;
  delete process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR;
});

async function claim(email: string, now?: Date) {
  const account = await getOrCreateAccount(email);
  return claimOwnerIfUnowned({ slug: SLUG, email, accountId: account.id }, now ? { now } : {});
}

describe("claimOwnerIfUnowned", () => {
  it("writes the owner, the account and the claimed state on an unowned tenant", async () => {
    const result = await claim("owner@example.com");
    expect(result.ok).toBe(true);
    const record = await loadSubscription(SLUG);
    expect(record.state).toBe("claimed");
    expect(record.ownerEmail).toBe("owner@example.com");
    expect(record.accountId).not.toBeNull();
    expect(record.claimedAt).not.toBeNull();
  });

  it("never overwrites an owner: a second address is email_mismatch and the first stays", async () => {
    await claim("owner@example.com");
    expect(await claim("stranger@example.com")).toEqual({ ok: false, reason: "email_mismatch" });
    expect((await loadSubscription(SLUG)).ownerEmail).toBe("owner@example.com");
    // The owner's own later link is fine.
    expect((await claim("owner@example.com")).ok).toBe(true);
  });

  it("two addresses racing on an unowned tenant: exactly one becomes the owner", async () => {
    const a = await getOrCreateAccount("a@example.com");
    const b = await getOrCreateAccount("b@example.com");
    const results = await Promise.all([
      claimOwnerIfUnowned({ slug: SLUG, email: "a@example.com", accountId: a.id }),
      claimOwnerIfUnowned({ slug: SLUG, email: "b@example.com", accountId: b.id }),
      claimOwnerIfUnowned({ slug: SLUG, email: "a@example.com", accountId: a.id }),
      claimOwnerIfUnowned({ slug: SLUG, email: "b@example.com", accountId: b.id }),
    ]);
    const owner = (await loadSubscription(SLUG)).ownerEmail;
    expect(owner === "a@example.com" || owner === "b@example.com").toBe(true);
    const winners = results.filter((r) => r.ok && r.record.ownerEmail !== owner);
    expect(winners).toHaveLength(0);
    // No call that reports success names anyone but the one owner, and the other address never succeeds.
    const loser = owner === "a@example.com" ? "b@example.com" : "a@example.com";
    const loserCalls = [0, 1, 2, 3].filter((i) => (i % 2 === 0 ? "a@example.com" : "b@example.com") === loser);
    for (const i of loserCalls) expect(results[i]!.ok).toBe(false);
  });

  it("a claimant that died holding the lease leaves the tenant claimable within two buckets, never wedged", async () => {
    const t0 = new Date("2026-09-28T10:00:00Z");
    const bucketMs = OWNER_LEASE_BUCKET_SECONDS * 1000;
    const lease = ownerLeaseStoreFor();
    expect(lease).not.toBeNull();
    // Take the lease the way a claimant does, then write nothing.
    const { createHash } = await import("node:crypto");
    const bucket = Math.floor(t0.getTime() / bucketMs);
    for (const b of [bucket, bucket + 1]) {
      await lease!.consume(createHash("sha256").update(`owner-lease.v1:${SLUG}:${b}`, "utf8").digest("hex"), new Date((bucket + 2) * bucketMs));
    }
    expect(await claim("owner@example.com", new Date(t0.getTime() + 1000))).toEqual({ ok: false, reason: "claim_unavailable" });
    expect((await loadSubscription(SLUG)).ownerEmail).toBeNull();
    const later = new Date(t0.getTime() + 2 * bucketMs + 1000);
    expect((await claim("owner@example.com", later)).ok).toBe(true);
    expect((await loadSubscription(SLUG)).ownerEmail).toBe("owner@example.com");
  });

  it("fails closed with no lease store", async () => {
    const account = await getOrCreateAccount("owner@example.com");
    expect(await claimOwnerIfUnowned({ slug: SLUG, email: "owner@example.com", accountId: account.id }, { lease: null })).toEqual({
      ok: false,
      reason: "claim_unavailable",
    });
  });
});
