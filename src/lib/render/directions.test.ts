import { describe, expect, it } from "vitest";
import { buildSample } from "@/app/control/samples/_lib/build";
import { syntheticSample } from "@/app/control/samples/_lib/testing";

/**
 * Issue #326: on the Tessaloma hero the phone hours broke after "10". These
 * hold the stylesheet rules; the line count itself was measured in a browser
 * (the widths and heights are in the pull request).
 */
describe("the promise hero's trust bar (issue #326)", () => {
  const built = buildSample(syntheticSample());
  const html = built.status === "ready" ? built.pages["/"]! : "";
  // The three across block is the one that turns the bar into a wrapping row.
  const start = html.indexOf("@media (min-width:960px){\n  .hero .trustbar .wrap{");
  const wide = html.slice(start, html.indexOf("\n}", start));

  it("keeps the hours words whole in one value", () => {
    expect(html).toContain("<strong>6 a.m. to 10 p.m.</strong>");
  });

  it("sizes every value to its own words, capped at the row so a long one cannot overflow", () => {
    expect(html).toContain(".hero .trustbar .tb-item strong{width:max-content;max-width:100%;");
  });

  it("gives each proof its own row until three fit across", () => {
    expect(html).toContain(".hero .trustbar .wrap{display:grid;grid-template-columns:minmax(0,1fr);");
    expect(html).not.toContain("grid-template-columns:repeat(3,1fr);padding:0;max-width:none");
    expect(html).toContain('.hero .trustbar .tb-item[data-span="row"]{grid-column:1/-1;');
  });

  it("draws three across from 960px with cells that start at the value's width and wrap as cells", () => {
    expect(start).toBeGreaterThan(-1);
    expect(wide).toContain(".hero .trustbar .wrap{display:flex;flex-wrap:wrap}");
    expect(wide).toContain(".hero .trustbar .tb-item{flex:1 1 auto;width:min-content;max-width:100%;");
    expect(wide).toContain('.hero .trustbar .tb-item[data-span="row"]{flex-basis:100%;');
  });
});
