import { renderToStaticMarkup } from "react-dom/server";
import { createElement, type ReactElement } from "react";
import { describe, expect, it } from "vitest";
import { PhoneMenu } from "./phone-menu";
import { SiteHeader } from "./site-chrome";

/** Issue #380: on `/`, Pricing and Questions are same-page jumps, and the open phone menu stayed over them. */
describe("issue #380: the phone menu closes when one of its links is tapped", () => {
  const menu = PhoneMenu({ children: createElement("nav", null) }) as ReactElement<{
    onClick: (e: { target: unknown; currentTarget: { open: boolean } }) => void;
  }>;
  const target = (isLink: boolean) => ({ closest: (sel: string) => (sel === "a" && isLink ? {} : null) });

  it("a tap on a link closes it", () => {
    const details = { open: true };
    menu.props.onClick({ target: target(true), currentTarget: details });
    expect(details.open).toBe(false);
  });

  it("a tap on Menu itself, or anywhere else in it, leaves it to the browser", () => {
    const details = { open: true };
    menu.props.onClick({ target: target(false), currentTarget: details });
    expect(details.open).toBe(true);
  });

  it("the server HTML is still the native details menu, with the same three links", () => {
    const html = renderToStaticMarkup(createElement(SiteHeader));
    const phone = html.slice(html.indexOf('<details class="np-menu">'), html.indexOf("</details>"));
    expect(phone).toContain("<summary>Menu</summary>");
    for (const href of ["/samples", "/#pricing", "/#questions"]) expect(phone).toContain(`href="${href}"`);
  });
});

/** Issue #443: with a keyboard, Escape did not close the menu and tabbing out left it over the page. */
describe("issue #443: the phone menu closes on Escape and when focus leaves it", () => {
  type Details = { open: boolean; contains: (n: unknown) => boolean; querySelector: (s: string) => unknown };
  const menu = PhoneMenu({ children: createElement("nav", null) }) as ReactElement<{
    onKeyDown: (e: { key: string; currentTarget: Details }) => void;
    onBlur: (e: { relatedTarget: unknown; currentTarget: Details }) => void;
  }>;
  const inside = { inside: true };
  const make = (open: boolean) => {
    const summary = { focused: false, focus() { summary.focused = true; } };
    const details: Details = {
      open,
      contains: (n) => n === inside || n === summary,
      querySelector: (s) => (s === "summary" ? summary : null),
    };
    return { details, summary };
  };

  it("Escape closes an open menu and puts focus back on Menu", () => {
    const { details, summary } = make(true);
    menu.props.onKeyDown({ key: "Escape", currentTarget: details });
    expect(details.open).toBe(false);
    expect(summary.focused).toBe(true);
  });

  it("other keys, or Escape on a closed menu, change nothing", () => {
    const open = make(true);
    menu.props.onKeyDown({ key: "Tab", currentTarget: open.details });
    expect(open.details.open).toBe(true);
    const closed = make(false);
    menu.props.onKeyDown({ key: "Escape", currentTarget: closed.details });
    expect(closed.summary.focused).toBe(false);
  });

  it("focus moving to something outside the menu closes it", () => {
    const { details } = make(true);
    menu.props.onBlur({ relatedTarget: { outside: true }, currentTarget: details });
    expect(details.open).toBe(false);
  });

  it("focus moving within the menu, or to nothing, leaves it open", () => {
    const { details } = make(true);
    menu.props.onBlur({ relatedTarget: inside, currentTarget: details });
    expect(details.open).toBe(true);
    menu.props.onBlur({ relatedTarget: null, currentTarget: details });
    expect(details.open).toBe(true);
  });
});
