import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CONFIRM_FIELDS, ATTEST_INPUT, VALUE_PREFIX } from "@/app/_lib/confirm/fields";
import * as store from "@/app/_lib/confirm/store";
import { submitConfirmationAction } from "../actions";
import ReceiptById, { metadata as byIdMetadata } from "./[id]/page";
import Receipt, { metadata } from "./page";

/** Issue #296: the receipt is public, so it prints no record and no operator wording. */

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set: () => undefined }) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));

afterEach(() => {
  store.clearConfirmedRecordsForTests();
  vi.restoreAllMocks();
});

// The old page was async and read `params`; called the way Next calls it, so this test runs against either.
const renderById = async (id: string) => renderToStaticMarkup(await (ReceiptById as (p: unknown) => unknown)({ params: Promise.resolve({ id }) }) as never);

describe("/confirm/receipt", () => {
  it("shows a saved record to nobody: a real id and a made up one draw the same page", async () => {
    store.saveConfirmedRecord({
      id: "real-id",
      placeId: "place-secret",
      facts: { business_name: "Halvard Example Plumbing", phone: "231-555-0188" },
      attestations: [],
      attestedAt: "2026-11-25T00:00:00.000Z",
    });
    const real = await renderById("real-id");
    expect(real).toBe(await renderById("not-a-real-id"));
    expect(real).toBe(renderToStaticMarkup(createElement(Receipt)));
    for (const leaked of ["Halvard", "231-555-0188", "place-secret", "real-id"]) expect(real).not.toContain(leaked);
    expect(real).not.toMatch(/operator|attestation|ledger|process memory|Phase 1|server instance/i);
    expect(real).toContain("Thanks for confirming your details");
  });

  it("is never indexed at either address", () => {
    expect(metadata.robots).toEqual({ index: false, follow: false });
    expect(byIdMetadata).toBe(metadata);
  });

  it("a finished /confirm/details lands on it, with no record id in the URL", async () => {
    const save = vi.spyOn(store, "saveConfirmedRecord");
    const form = new FormData();
    for (const f of CONFIRM_FIELDS) form.set(`${VALUE_PREFIX}${f.key}`, "Example value");
    form.set(ATTEST_INPUT, "on");
    await expect(submitConfirmationAction(form)).rejects.toThrow(/^REDIRECT \/confirm\/receipt$/);
    expect(save).toHaveBeenCalledTimes(1);
  });
});
