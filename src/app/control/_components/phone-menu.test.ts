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
