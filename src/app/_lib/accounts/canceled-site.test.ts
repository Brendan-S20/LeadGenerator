import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BillingEvent } from "@/lib/providers/billing";
import { handleBillingEvent } from "@/app/_lib/billing/webhook";
import { emptySubscription, overwriteSubscription, type StoreRoot } from "@/app/_lib/billing/store";
import { filesPublishStore } from "@/app/_lib/publish/store";
import { isLiveForOwner } from "@/app/_lib/publish/publish";
import { AccountStatusLine, stateLine, type AccountStatusView } from "@/app/control/account/status";
import { canceledSiteLine } from "./notices";
import { canceledSiteOf } from "./tenant-state";

/**
 * Issue #803. After a cancel, the account page's site line must say what is
 * true of the site. The cancel is the real one: the `subscription.canceled`
 * webhook event through `handleBillingEvent`, whose side effect unpublishes
 * the tenant (ADR-0034). The line is built the way `statusViewFor` in the
 * account page builds it (`canceledSiteOf`, then `canceledSiteLine`) and
 * rendered by the status card. Files mode, on temp folders.
 */

const SLUG = "acme-hvac";
const STILL_UP = "Your site is still up. If that changes, we'll email you first.";
const OFFLINE = "Your site is offline now.";

let dir: string;
let root: StoreRoot;
const saved = { subs: process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR, publish: process.env.NORTHLIGHT_PUBLISH_DIR };

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "northlight-canceled-site-"));
  process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR = join(dir, "subscriptions");
  process.env.NORTHLIGHT_PUBLISH_DIR = join(dir, "publish");
  root = { subscriptionsRoot: process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR };
  await overwriteSubscription({ ...emptySubscription(SLUG), state: "active", live: true, tier: "growth", activeSessionId: "cs_live_1" }, root);
  await filesPublishStore().setState(SLUG, { status: "live", publishedAt: "2026-10-17T21:00:00.000Z" });
});

afterEach(() => {
  vi.restoreAllMocks();
  if (saved.subs === undefined) delete process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR;
  else process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR = saved.subs;
  if (saved.publish === undefined) delete process.env.NORTHLIGHT_PUBLISH_DIR;
  else process.env.NORTHLIGHT_PUBLISH_DIR = saved.publish;
  rmSync(dir, { recursive: true, force: true });
});

const cancelEvent = (): BillingEvent =>
  ({ type: "subscription.canceled", sessionId: "cs_live_1", tenantSlug: SLUG, tier: "growth", occurredAt: new Date("2026-10-18T12:00:00.000Z"), test: false }) as BillingEvent;

/** The status card, as the account page builds it for a canceled tenant. */
async function accountCard(): Promise<string> {
  const view: AccountStatusView = {
    state: "canceled",
    line: stateLine("canceled", { live: null, read: null }),
    canceledSiteLine: canceledSiteLine(await canceledSiteOf(SLUG)),
    exportProfile: null,
    exportSite: null,
  };
  return renderToStaticMarkup(createElement(AccountStatusLine, { view })).replace(/&#x27;/g, "'");
}

describe("the canceled site line after a real cancel", () => {
  it("while the plan is active and the site is live, the site is up", async () => {
    expect(await canceledSiteOf(SLUG)).toEqual({ kind: "up" });
  });

  it("after the cancel webhook the site is offline, and the card says so rather than 'still up'", async () => {
    const result = await handleBillingEvent(cancelEvent(), root);
    expect(result.record.state).toBe("canceled");
    // What Overview reads: the site is not live for the owner.
    expect(isLiveForOwner(await filesPublishStore().state(SLUG), result.record)).toBe(false);
    const card = await accountCard();
    expect(card).toContain(OFFLINE);
    expect(card).not.toContain(STILL_UP);
    expect(card).not.toContain("still up");
  });

  it("when the unpublish write fails, the canceled plan still reads offline (the serving rule needs an active plan)", async () => {
    await handleBillingEvent(cancelEvent(), root, { unpublish: async () => "failed" });
    expect((await filesPublishStore().state(SLUG)).status).toBe("live");
    expect(await canceledSiteOf(SLUG)).toEqual({ kind: "offline" });
  });

  it("a failed read answers offline, never up, and logs the error class only", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const site = await canceledSiteOf(SLUG, {
      loadRecord: async () => ({ state: "canceled" }),
      publishState: async () => {
        throw Object.assign(new Error("connection refused postgres://user:secret@db.internal/x"), { name: "PgError" });
      },
    });
    expect(site).toEqual({ kind: "offline" });
    expect(log).toHaveBeenCalledOnce();
    expect(String(log.mock.calls[0]![0])).toBe("[account] canceled site read failed: PgError");
    expect(String(log.mock.calls[0]![0])).not.toContain("secret");
  });
});
