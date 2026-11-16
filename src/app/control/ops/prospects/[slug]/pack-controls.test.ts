import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PACK_IDS } from "@/lib/industry/packs";
import type { ProspectRow } from "@/app/_lib/ops/prospects";
import { PackControls, packResult } from "./pack-controls";

/** Issue #221: the set-pack control draws only for a prospect with no pack, and as a form only for a write session. */

const row = (vertical: string | null) => ({ record: "record", vertical }) as unknown as ProspectRow;
const render = (props: Parameters<typeof PackControls>[0]) => renderToStaticMarkup(createElement(PackControls, props));

describe("PackControls", () => {
  it("offers exactly our pack ids to a write session when the vertical is null", () => {
    const html = render({ slug: "x-roofing", row: row(null), write: { csrf: "tok" }, result: null });
    expect(html).toContain('name="action" value="set_pack"');
    expect(html).toContain('action="/ops/intake/act"');
    const values = [...html.matchAll(/<option value="([^"]*)"/g)].map((m) => m[1]).filter(Boolean);
    expect(values).toEqual([...PACK_IDS]);
  });

  it("shows a read-only session the gap and no form", () => {
    const html = render({ slug: "x-roofing", row: row(null), write: null, result: null });
    expect(html).toContain("photo link will be refused");
    expect(html).not.toContain("<form");
  });

  it("draws nothing once a pack is recorded, except the last result", () => {
    expect(render({ slug: "x-roofing", row: row("trades_replacement"), write: { csrf: "tok" }, result: null })).toBe("");
    const html = render({ slug: "x-roofing", row: row("trades_replacement"), write: { csrf: "tok" }, result: packResult({ pack: "set" }) });
    expect(html).toContain("Industry pack recorded.");
    expect(html).not.toContain("<form");
  });

  it("echoes nothing from the query that is not a fixed line", () => {
    expect(packResult({ pack: "<script>" })).toBeNull();
    expect(packResult({ pack: ["set"] })).toBeNull();
  });
});
