import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { fakeDb } from "@/lib/providers/db";
import { ensureTenant } from "@/app/_lib/testing/store-backend";
import { NOTICE_DAYS, OFFER_TAKEDOWN_AUDIT, offerTakedownNotice, takedownLedger, type TakedownLedger, type TakedownLedgerRow } from "./takedown";
import { OfferTakedownNote } from "@/app/control/account/offer-takedown";
import { OfferTakedownForm, takedownResultLine } from "@/app/control/ops/businesses/offers/takedown-form";
import { tabFor } from "@/app/control/account/portal/tabs";

const NOW = new Date("2026-11-28T18:00:00.000Z");

function ledgerOf(rows: TakedownLedgerRow[], seen: Array<{ target?: string; since: Date }> = []): TakedownLedger {
  return {
    list: async ({ actions, target, since }) => {
      seen.push({ ...(target !== undefined ? { target } : {}), since });
      return rows.filter((r) => actions.includes(r.action) && Date.parse(r.at) >= since.getTime());
    },
  };
}

const row = (target: string, at: string, reason = "wording", offerText = "Best price in town"): TakedownLedgerRow => ({
  action: OFFER_TAKEDOWN_AUDIT,
  target,
  detail: { slug: target, offer: { offerText }, reason, note: "internal only", removed: true },
  at,
});

describe("offerTakedownNotice", () => {
  it("reads this tenant's takedowns only, in the last NOTICE_DAYS, and shows the latest", async () => {
    const db = fakeDb();
    await ensureTenant("alpha-heating", db);
    const seen: Array<{ target?: string; since: Date }> = [];
    const ledger = ledgerOf([row("alpha-heating", "2026-11-20T15:00:00.000Z", "claim", "Old"), row("alpha-heating", "2026-11-25T15:00:00.000Z")], seen);
    const notice = await offerTakedownNotice("alpha-heating", { ledger, store: db.siteOffers, now: NOW });
    expect(notice).toEqual({ kind: "down", at: "2026-11-25T15:00:00.000Z", reason: "wording", offerText: "Best price in town" });
    expect(seen).toEqual([{ target: "alpha-heating", since: new Date(NOW.getTime() - NOTICE_DAYS * 86_400_000) }]);
  });

  it("never shows another tenant's row, even if the ledger returned one", async () => {
    const db = fakeDb();
    const ledger = ledgerOf([row("bravo-heating", "2026-11-25T15:00:00.000Z")]);
    expect(await offerTakedownNotice("alpha-heating", { ledger, store: db.siteOffers, now: NOW })).toBeNull();
  });

  it("is null past the window, with no ledger (files mode), and on a failed read", async () => {
    const db = fakeDb();
    expect(await offerTakedownNotice("alpha-heating", { ledger: ledgerOf([row("alpha-heating", "2026-10-01T15:00:00.000Z")]), store: db.siteOffers, now: NOW })).toBeNull();
    expect(await offerTakedownNotice("alpha-heating", { ledger: null, store: db.siteOffers, now: NOW })).toBeNull();
    const broken: TakedownLedger = { list: async () => Promise.reject(new Error("down")) };
    expect(await offerTakedownNotice("alpha-heating", { ledger: broken, store: db.siteOffers, now: NOW })).toBeNull();
    expect(takedownLedger({ DATA_BACKEND: "files" })).toBeNull();
  });

  it("an unknown reason code reads as other; a newer offer reads as corrected", async () => {
    const db = fakeDb();
    await ensureTenant("alpha-heating", db);
    const ledger = ledgerOf([row("alpha-heating", "2026-11-25T15:00:00.000Z", "<script>")]);
    expect(await offerTakedownNotice("alpha-heating", { ledger, store: db.siteOffers, now: NOW })).toMatchObject({ kind: "down", reason: "other" });
    await db.siteOffers.put("alpha-heating", { offerText: "$50 off a tune-up", terms: null, startsOn: "2026-11-26", endsOn: "2026-12-20", setBy: "acct", at: new Date("2026-11-26T12:00:00.000Z") });
    expect(await offerTakedownNotice("alpha-heating", { ledger, store: db.siteOffers, now: NOW })).toEqual({ kind: "corrected", at: "2026-11-25T15:00:00.000Z" });
  });
});

describe("the owner's note on My site", () => {
  const save = async () => undefined;
  const render = (props: Partial<Parameters<typeof OfferTakedownNote>[0]>) =>
    renderToStaticMarkup(
      createElement(OfferTakedownNote, {
        notice: { kind: "down", at: "2026-11-25T15:00:00.000Z", reason: "claim", offerText: "Best price in town" },
        day: "2026-11-25",
        canPost: true,
        today: "2026-11-28",
        saveAction: save,
        ...props,
      }),
    );

  it("says we took it down, when, the plain reason, and offers the corrected-offer form", () => {
    const html = render({});
    expect(html).toContain("We took down your offer");
    expect(html).toContain("Best price in town");
    expect(html).toContain("It made a claim we could not confirm");
    expect(html).toContain("Your site no longer shows it.");
    expect(html).toContain('name="offerText"');
    expect(html).not.toContain("internal only");
  });

  it("draws no form for a plan that cannot post one, and nothing with no notice", () => {
    expect(render({ canPost: false })).not.toContain('name="offerText"');
    expect(render({ notice: null })).toBe("");
  });

  it("draws the corrected line after a newer offer", () => {
    const html = render({ notice: { kind: "corrected", at: "2026-11-25T15:00:00.000Z" } });
    expect(html).toContain("corrected offer you posted since replaces it");
    expect(html).not.toContain('name="offerText"');
  });

  it("offer return codes land on My site", () => {
    expect(tabFor({ offer: "saved" })).toBe("site");
    expect(tabFor({ offer: "claims" })).toBe("site");
  });
});

describe("the ops Take down control", () => {
  it("posts the slug, the seen offer, the CSRF token, a reason and the typed confirm", () => {
    const html = renderToStaticMarkup(createElement(OfferTakedownForm, { offer: { slug: "alpha-heating", updatedAt: "2026-11-20T15:00:00.000Z" }, csrf: "tok" }));
    expect(html).toContain('action="/ops/offers/act"');
    expect(html).toContain('name="offerUpdatedAt" value="2026-11-20T15:00:00.000Z"');
    expect(html).toContain('name="csrf" value="tok"');
    expect(html).toContain('name="reason"');
    expect(html).toContain('name="typedSlug"');
  });

  it("result lines come from fixed copy only", () => {
    expect(takedownResultLine("done")).toMatch(/nothing was emailed or texted/);
    expect(takedownResultLine("<script>")).toBeNull();
    expect(takedownResultLine("toString")).toBeNull();
    expect(takedownResultLine(undefined)).toBeNull();
  });
});
