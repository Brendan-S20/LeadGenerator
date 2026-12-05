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
