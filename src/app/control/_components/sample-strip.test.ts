import { readFileSync } from "node:fs";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { SampleStrip } from "./sample-strip";

/** Issue #435: a peeking sample card that took keyboard focus stayed mostly off screen. */
describe("issue #435: a sample card that takes keyboard focus scrolls fully into the strip", () => {
  const strip = SampleStrip({ children: createElement("li", null) }) as ReactElement<{
    className: string;
    onFocus: (e: { target: unknown }) => void;
  }>;
  function card(keyboard: boolean) {
    const li = { scrollIntoView: vi.fn() };
    const target = { matches: (sel: string) => sel === ":focus-visible" && keyboard, closest: (sel: string) => (sel === "li" ? li : null) };
    return { li, target };
  }

  it("keyboard focus scrolls the card's item to the nearest edge, which the row's snap then lines up", () => {
    const { li, target } = card(true);
    strip.props.onFocus({ target });
    expect(li.scrollIntoView).toHaveBeenCalledWith({ block: "nearest", inline: "nearest" });
  });

  it("mouse or touch focus leaves the strip where it is, so a click never moves the card under the pointer", () => {
    const { li, target } = card(false);
    strip.props.onFocus({ target });
    expect(li.scrollIntoView).not.toHaveBeenCalled();
  });

  it("the server HTML is the same plain list, with no wrapper", () => {
    const html = renderToStaticMarkup(createElement(SampleStrip, null, createElement("li", null, "card")));
    expect(html).toBe('<ul class="smp-row"><li>card</li></ul>');
  });
});

/** Issue #765: on a phone the next card showed about 80px, cutting its name mid-word. */
describe("issue #765: the phone row is one card and a thin edge of the next", () => {
  const css = readFileSync(new URL("./landing.tsx", import.meta.url), "utf8");
  const rule = /@media \(max-width:599px\)\{\.smp-row\{grid-auto-columns:calc\(100% \+ var\(--np-gutter\) - var\(--np-gap\) - (\d+)px\)\}\}/;

  it("the edge is narrower than the 21px before a card's first word (border, padding, label padding)", () => {
    expect(Number(css.match(rule)?.[1])).toBeGreaterThan(0);
    expect(Number(css.match(rule)?.[1])).toBeLessThan(21);
    expect(css).toContain(".smp-card{display:flex;flex-direction:column;gap:8px;height:100%;padding:12px 12px 20px;border:1px solid");
    expect(css).toContain(".smp-trade,.smp-name,.smp-label,.smp-go{padding:0 8px}");
  });

  it("comes after the base row rule, so it wins", () => {
    expect(css.search(rule)).toBeGreaterThan(css.indexOf(".smp-row{list-style:none"));
  });
});

/** Printed on Letter paper, the scroll row kept only what fit the page, so the third sample card was cut in half. */
describe("printed, the sample cards wrap onto rows instead of running off the page", () => {
  const css = readFileSync(new URL("./landing.tsx", import.meta.url), "utf8");
  const print = css.slice(css.indexOf("@media print{\n  .smp-row{"));

  it("the print rule turns the row into wrapping columns with nothing hidden sideways, each card kept whole", () => {
    expect(print.startsWith("@media print{")).toBe(true);
    const rule = print.slice(0, print.indexOf("\n}\n"));
    expect(rule).toContain("grid-auto-flow:row");
    expect(rule).toContain("grid-template-columns:repeat(auto-fit,minmax(min(100%,200px),1fr))");
    expect(rule).toContain("overflow:visible");
    expect(rule).toContain(".smp-row>li{break-inside:avoid}");
  });

  it("comes after the base and phone row rules, so it wins on paper", () => {
    expect(css.indexOf("@media print{\n  .smp-row{")).toBeGreaterThan(css.indexOf("@media (max-width:599px){.smp-row{"));
  });
});
