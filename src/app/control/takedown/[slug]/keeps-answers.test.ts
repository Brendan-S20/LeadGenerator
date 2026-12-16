import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TakedownState } from "./actions";
import { TakedownForm } from "./takedown-form";

/**
 * Issue #817: every answer but "sent" draws the form again with what the
 * visitor typed. The real post, in a browser, is in
 * `keeps-answers.browser.test.ts`; CI has no Chromium, so this holds the markup.
 */
const held = vi.hoisted(() => ({ state: { status: "idle" } as unknown }));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useActionState: () => [held.state, () => undefined, false],
}));

function render(state: TakedownState): string {
  held.state = state;
  return renderToStaticMarkup(createElement(TakedownForm, { action: async () => state, honeypot: "company_url" }));
}

/** The one tag carrying every given attribute. */
function tag(html: string, ...attrs: string[]): string {
  const found = (html.match(/<(?:input|textarea)[^>]*>/g) ?? []).filter((t) => attrs.every((a) => t.includes(a)));
  expect(found).toHaveLength(1);
  return found[0]!;
}

const values = { name: "Pat Alpha", email: "pat@alpha.example", relationship: "staff", scope: "photo", target: "the van photo", message: "It shows my van." };
const refused: TakedownState[] = [
  { status: "invalid", errors: ["target"], values },
  { status: "limited", values },
  { status: "failed", values },
];

describe("the take-down form after a refused post (#817)", () => {
  beforeEach(() => void (held.state = { status: "idle" }));

  it.each(refused)("keeps every answer when the post is $status", (state) => {
    const html = render(state);
    expect(tag(html, 'name="name"')).toContain('value="Pat Alpha"');
    expect(tag(html, 'name="email"')).toContain('value="pat@alpha.example"');
    expect(tag(html, 'name="target"')).toContain('value="the van photo"');
    expect(html).toContain(">It shows my van.</textarea>");
    expect(tag(html, 'name="relationship"', 'value="staff"')).toContain("checked");
    expect(tag(html, 'name="relationship"', 'value="owner"')).not.toContain("checked");
    expect(tag(html, 'name="scope"', 'value="photo"')).toContain("checked");
    expect(tag(html, 'name="scope"', 'value="site"')).not.toContain("checked");
  });

  it.each(refused)("draws one notice that can take focus when the post is $status (#819)", (state) => {
    expect(render(state).match(/<(?:p|div) class="st-summary[^>]*>/g)).toEqual([expect.stringMatching(/role="alert".*tabindex="-1"/)]);
  });

  it("a fresh form is empty, with the whole site picked and nobody picked for who they are", () => {
    const html = render({ status: "idle" });
    expect(tag(html, 'name="name"')).toContain('value=""');
    expect(tag(html, 'name="scope"', 'value="site"')).toContain("checked");
    expect(html.match(/checked/g)).toHaveLength(1);
  });
});
