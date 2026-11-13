import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { OpsGalleryRow } from "@/app/_lib/ops/owner-gallery";
import { MOVED, navPages } from "../_components/ops-nav";
import { OpsGalleryView } from "./view";

/** Issue #66: /ops/gallery renders every pair read only, with its status and the existing withdraw confirm links. */

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const row = (slug: string, n: number, caption: string, status: OpsGalleryRow["status"]): OpsGalleryRow => ({
  pair: {
    id: id(100 + n),
    slug,
    beforeMediaId: id(2 * n),
    afterMediaId: id(2 * n + 1),
    caption,
    position: n,
    setBy: "acct_test",
    createdAt: "2026-10-29T12:00:00.000Z",
    updatedAt: "2026-10-29T12:00:00.000Z",
  },
  status,
});

describe("/ops/gallery view", () => {
  it("renders each pair with its tenant, number, caption, status and withdraw links, and no form", () => {
    const html = renderToStaticMarkup(
      createElement(OpsGalleryView, {
        rows: [
          row("alpha-roofing", 1, "Tear-off & new roof <Okemos>", "showing"),
          row("alpha-roofing", 2, "Cedar shake to architectural shingle", "photo_off"),
          row("bravo-roofing", 3, "Storm damage, two slopes replaced", "plan"),
        ],
      }),
    );
    expect(html).toContain("1 of 3 showing");
    expect(html).toContain('href="/ops/prospects/alpha-roofing"');
    expect(html).toContain("Tear-off &amp; new roof &lt;Okemos&gt;");
    expect(html).toContain("not shown: a photo is withdrawn, rejected or its grant revoked");
    expect(html).toContain("not shown: the plan has no gallery");
    expect(html).toContain(`href="/ops/uploads/confirm?action=withdraw&amp;slug=alpha-roofing&amp;id=${id(2)}"`);
    expect(html).toContain(`href="/ops/uploads/confirm?action=withdraw&amp;slug=alpha-roofing&amp;id=${id(3)}"`);
    expect([...html.matchAll(/<td class="ops-num">(\d+)<\/td>/g)].map((m) => m[1])).toEqual(["1", "2", "1"]);
    expect(html).not.toContain("<form");
    expect(html).not.toContain(String.fromCharCode(0x2014));
  });

  it("says so when no owner has a pair", () => {
    const html = renderToStaticMarkup(createElement(OpsGalleryView, { rows: [] }));
    expect(html).toContain("No pairs yet.");
    expect(html).toContain("0 of 0 showing");
  });

  it("is a Media sub-page, not primary navigation, and the old path redirects", () => {
    expect(navPages().map((n) => n.href)).toContain("/ops/media/gallery");
    expect(MOVED["/ops/gallery"]).toBe("/ops/media/gallery");
  });
});
