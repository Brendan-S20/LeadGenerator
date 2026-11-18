import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it } from "vitest";
import { HELD_HEADING, HELD_LINES, PUBLISH_BUTTON, PUBLISH_LINES, REVIEW_CHECKBOX, publishLine } from "@/app/_lib/publish/copy";
import { ownerPublishHold, publishSite, unpublishTenant, type PublishDeps } from "@/app/_lib/publish/publish";
import { ownerPublish, ownerPublishView } from "@/app/_lib/publish/review";
import type { PublishStore } from "@/app/_lib/publish/store";
import { activePlan, builtServed, ownerSuppliedProof, stubSource, tempPublishStore, vandenbergFacts } from "@/app/_lib/publish/testing";
import type { ProspectRecord, ServedSite } from "@/app/_lib/sites/store";
import { PublishSection } from "./publish";

/**
 * Issue #251, Product review 5931586252: once a plan resumes, the owner's
 * Confirm and publish must not put a site back over an ops hold, a take-down,
 * or an open take-down request. An operator still can. The owner reads a plain
 * line in place of the form. Files stores in a temp dir; no provider, no DB.
 */

const SLUG = "fixture-hold-roofing";
const AT = new Date("2026-11-17T15:00:00.000Z");
const OWNER = { accountId: "acct_fixture_hold", email: "owner@fixture-hold.example.invalid" };
const noop = async () => undefined;

let record: ProspectRecord;
let served: ServedSite;

beforeAll(async () => {
  record = { slug: SLUG, facts: vandenbergFacts(), proof: ownerSuppliedProof() };
  served = await builtServed(SLUG, record);
}, 60_000);

function setup(open = 0) {
  const store = tempPublishStore();
  const source = stubSource({ record, served });
  const deps = (patch: Partial<PublishDeps> = {}): PublishDeps => ({
    live: true,
    store,
    source,
    subscription: async (s) => activePlan(s),
    factsGate: async () => ({ kind: "off" }),
    hasPhone: async () => true,
    pause: async () => null,
    openTakedowns: async () => open,
    now: () => AT,
    ...patch,
  });
  return { store, source, deps };
}

/** Live through the owner's own review, then taken down the way the case says. */
async function liveThenDown(store: PublishStore, deps: () => PublishDeps, cause: "operator_hold" | "owner_takedown_request" | "paused" | null): Promise<void> {
  expect(await ownerPublish(SLUG, OWNER, true, deps())).toBe("live");
  if (cause === null) return;
  // A billing pause first, then (for a hold or take-down) ops' Take offline on the paused site.
  await unpublishTenant(SLUG, "paused", "billing", { store, now: () => AT });
  if (cause !== "paused") expect(await unpublishTenant(SLUG, cause, "operator:op_1", { store, now: () => AT })).toBe("recorded");
}

const view = (store: PublishStore, open: number) =>
  ownerPublishView(SLUG, activePlan(SLUG), { root: "customerready.app", token: "tok" }, { store, source: stubSource({ record, served }), openTakedowns: async () => open });

describe("the owner cannot publish over ops (issue #251)", () => {
  it("an ops hold: the owner is refused offline_hold, the site stays paused, and a refused row says why", async () => {
    const { store, deps } = setup();
    await liveThenDown(store, deps, "operator_hold");
    expect(await ownerPublish(SLUG, OWNER, true, deps())).toBe("offline_hold");
    expect((await store.state(SLUG)).status).toBe("paused");
    expect(await store.latestEvent(SLUG)).toMatchObject({ action: "refused", result: "offline_hold" });
  });

  it("a take-down (also when ops took it down while live): the owner is refused takedown", async () => {
    const { store, deps } = setup();
    await liveThenDown(store, deps, "owner_takedown_request");
    expect(await ownerPublish(SLUG, OWNER, true, deps())).toBe("takedown");
    expect((await store.state(SLUG)).status).toBe("paused");

    const live = setup();
    expect(await ownerPublish(SLUG, OWNER, true, live.deps())).toBe("live");
    expect(await unpublishTenant(SLUG, "owner_takedown_request", "operator:op_1", { store: live.store, now: () => AT })).toBe("unpublished");
    expect(await ownerPublish(SLUG, OWNER, true, live.deps())).toBe("takedown");
  });

  it("an open take-down request: the owner is refused takedown_requested, even after a plain billing pause", async () => {
    const { store, deps } = setup(1);
    await liveThenDown(store, () => deps({ openTakedowns: async () => 0 }), "paused");
    expect(await ownerPublish(SLUG, OWNER, true, deps())).toBe("takedown_requested");
    expect((await store.state(SLUG)).status).toBe("paused");
  });

  it("the billing resume is held the same way (it is not an operator)", async () => {
    const { store, deps } = setup();
    await liveThenDown(store, deps, "operator_hold");
    expect(await publishSite(SLUG, "billing", deps())).toMatchObject({ ok: false, reason: "offline_hold" });
  });

  it("an operator still publishes over a hold, a take-down and an open request", async () => {
    for (const cause of ["operator_hold", "owner_takedown_request"] as const) {
      const { store, deps } = setup(1);
      await liveThenDown(store, () => deps({ openTakedowns: async () => 0 }), cause);
      expect(await publishSite(SLUG, "operator:op_1", deps())).toMatchObject({ ok: true });
      expect((await store.state(SLUG)).status).toBe("live");
    }
  });

  it("a plain billing pause with nothing open is not held: the owner publishes again", async () => {
    const { store, deps } = setup();
    await liveThenDown(store, deps, "paused");
    expect(await ownerPublish(SLUG, OWNER, true, deps())).toBe("live");
  });

  it("a hold that cannot be read refuses (unavailable), never publishes", async () => {
    const { store, deps } = setup();
    await liveThenDown(store, deps, "paused");
    expect(await ownerPublish(SLUG, OWNER, true, deps({ openTakedowns: async () => Promise.reject(new Error("db away")) }))).toBe("unavailable");
    expect((await store.state(SLUG)).status).toBe("paused");
    await expect(ownerPublishHold(SLUG, { store, openTakedowns: async () => Promise.reject(new Error("db away")) })).rejects.toThrow();
  });
});

describe("the cancel line while ops holds the site (issue #251)", () => {
  it("a running plan whose public site is held shows the paused cancel line, never the general line's \"stay up\"", async () => {
    const { AccountView } = await import("./view");
    const { CANCEL_BUTTON_FINE_PRINT, CANCEL_BUTTON_FINE_PRINT_PAUSED } = await import("@/app/_lib/accounts/copy");
    const render = (held: boolean) =>
      renderToStaticMarkup(
        createElement(AccountView, {
          businessName: "Fixture Hold Roofing",
          email: OWNER.email,
          subscription: activePlan(SLUG),
          previewLink: `https://${SLUG}.customerready.example.invalid/?k=tok`,
          renewal: null,
          receiptRows: [],
          statusView: { state: "active", line: null, canceledSiteLine: null, exportProfile: null, exportSite: null },
          query: {},
          cancelAction: noop,
          chooseTierAction: noop,
          updateCardAction: noop,
          publicSiteHeld: held,
        }),
      )
        .replace(/&#x27;/g, "'")
        .replace(/\s+/g, " ");
    expect(render(true)).toContain(CANCEL_BUTTON_FINE_PRINT_PAUSED);
    expect(render(true)).not.toContain(CANCEL_BUTTON_FINE_PRINT);
    expect(render(false)).toContain(CANCEL_BUTTON_FINE_PRINT);
  });
});

describe("the owner reads a line, not the form (issue #251)", () => {
  it("ownerPublishView answers held with the reason, for each case", async () => {
    const hold = setup();
    await liveThenDown(hold.store, hold.deps, "operator_hold");
    expect(await view(hold.store, 0)).toEqual({ kind: "held", reason: "offline_hold" });

    const takedown = setup();
    await liveThenDown(takedown.store, takedown.deps, "owner_takedown_request");
    expect(await view(takedown.store, 0)).toEqual({ kind: "held", reason: "takedown" });

    const open = setup();
    await liveThenDown(open.store, open.deps, "paused");
    expect(await view(open.store, 1)).toEqual({ kind: "held", reason: "takedown_requested" });
    expect((await view(open.store, 0)).kind).toBe("review");
  });

  for (const reason of ["offline_hold", "takedown", "takedown_requested"] as const) {
    it(`${reason}: the section shows the line and no form, checkbox or button`, () => {
      const html = renderToStaticMarkup(createElement(PublishSection, { view: { kind: "held", reason }, action: noop, message: null, now: AT }))
        .replace(/&#x27;/g, "'")
        .replace(/&amp;/g, "&");
      expect(html).toContain(HELD_HEADING);
      expect(html).toContain(HELD_LINES[reason]);
      expect(html).not.toContain("<form");
      expect(html).not.toContain(PUBLISH_BUTTON);
      expect(html).not.toContain(REVIEW_CHECKBOX);
      // The same line answers a refused attempt.
      expect(publishLine(reason)).toBe(HELD_LINES[reason]);
      expect(PUBLISH_LINES[reason]).toBe(HELD_LINES[reason]);
    });
  }

  it("the lines are the proposed wording, word for word, and none says the site is public", () => {
    // Issue #257: each ends with the billing line; takedown_requested's is Brendan's approved line (Nov 17 2026, 12:02 PM ET).
    expect(HELD_LINES).toEqual({
      offline_hold:
        "We took your site offline for now, so it can't go public from here. Your private link still works. If you have a question, contact us. Your plan and its billing keep running.",
      takedown:
        "We took your site offline because we got a request to remove it. It can't go public from here. Contact us to put it back up. Your private link still works. Your plan and its billing keep running. You can cancel any time from Plan & domain.",
      takedown_requested:
        "We got a request to take your site down, and we're looking into it. Your site can't go public from here until we're done. Your private link still works. Your plan keeps running while we look into it.",
    });
    expect(HELD_HEADING).toBe("Your public site is offline");
  });
});
