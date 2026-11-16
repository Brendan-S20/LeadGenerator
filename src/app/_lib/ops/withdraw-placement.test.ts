import { describe, expect, it } from "vitest";
import { WITHDRAW_PLACEMENT_LINE, withdrawPlacementForConfirm, type WithdrawPlacementDeps } from "./withdraw-placement";

/**
 * Issue #66, the read-only review of 2026-11-15: the withdraw confirm promises
 * the owner an email only when the photo is on the site, as the promote's
 * removal notice goes only then. On the served pages or in the owner's
 * gallery counts as on the site; anything else mentions no email.
 */

const SLUG = "cr-test-roofing";
const ID = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const page = (id: string) => `<figure class="job filled"><img src="/_media/${id}/640.webp"></figure>`;

const deps =
  (over: Partial<WithdrawPlacementDeps> = {}): (() => WithdrawPlacementDeps) =>
  () => ({ readServed: async () => ({ pages: { "/": page(OTHER) } }), galleryShowing: async () => new Set<string>(), ...over });

describe("withdraw confirm: is the photo on the site? (issue #66)", () => {
  it("on the served pages is on the site", async () => {
    expect(await withdrawPlacementForConfirm(SLUG, ID, deps({ readServed: async () => ({ pages: { "/": page(ID) } }) }))).toBe("on_site");
  });

  it("drawn only by the owner's gallery is on the site", async () => {
    expect(await withdrawPlacementForConfirm(SLUG, ID, deps({ galleryShowing: async () => new Set([ID]) }))).toBe("on_site");
  });

  it("an approved photo no page or pair draws is off the site; so is any photo when nothing is served", async () => {
    expect(await withdrawPlacementForConfirm(SLUG, ID, deps())).toBe("off_site");
    expect(await withdrawPlacementForConfirm(SLUG, ID, deps({ readServed: async () => null }))).toBe("off_site");
    const { galleryShowing: _unused, ...noGallery } = deps()();
    expect(await withdrawPlacementForConfirm(SLUG, ID, () => noGallery)).toBe("off_site");
  });

  it("a read that throws is unknown, never off the site", async () => {
    const down = async (): Promise<never> => {
      throw new Error("db down");
    };
    expect(await withdrawPlacementForConfirm(SLUG, ID, deps({ readServed: down }))).toBe("unknown");
    expect(await withdrawPlacementForConfirm(SLUG, ID, deps({ galleryShowing: down }))).toBe("unknown");
    expect(
      await withdrawPlacementForConfirm(SLUG, ID, () => {
        throw new Error("not wired");
      }),
    ).toBe("unknown");
  });

  it("promises the owner's email only when the photo is on the site", () => {
    expect(WITHDRAW_PLACEMENT_LINE.on_site).toMatch(/owner is emailed/);
    expect(WITHDRAW_PLACEMENT_LINE.off_site).not.toMatch(/email/i);
    expect(WITHDRAW_PLACEMENT_LINE.off_site).toMatch(/not on the customer's site/);
    // Unknown never promises: the email is conditional on the photo being up.
    expect(WITHDRAW_PLACEMENT_LINE.unknown).toMatch(/^Could not read/);
    expect(WITHDRAW_PLACEMENT_LINE.unknown).toMatch(/If it is, .*emailed/);
    for (const line of Object.values(WITHDRAW_PLACEMENT_LINE)) expect(line.includes(String.fromCharCode(0x2014))).toBe(false);
  });
});
