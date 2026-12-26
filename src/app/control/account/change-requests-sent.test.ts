import { describe, expect, it } from "vitest";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CHANGE_REQUEST_ALLOWANCE } from "@/app/_lib/change-requests/allowance";
import { CHANGE_REQUEST_LIMIT_MESSAGE, type OwnerChangeRequestView } from "@/app/_lib/change-requests/store";
import { ChangeRequestsSection } from "./change-requests";

const view: OwnerChangeRequestView = {
  tier: "growth",
  allowance: CHANGE_REQUEST_ALLOWANCE.growth,
  used: 1,
  periodLabel: "2026-11",
  rows: [],
};
const noop = async () => {};
const draw = (message: string) => renderToStaticMarkup(h(ChangeRequestsSection, { view, submitAction: noop, message }));

describe("change request messages", () => {
  it("draws a received request as success, not as an error", () => {
    const html = draw("Request received.");
    expect(html).toContain('<p class="change-sent" role="status">Request received.</p>');
    expect(html).not.toContain("np-error");
  });

  it("keeps a refusal as an error", () => {
    expect(draw(CHANGE_REQUEST_LIMIT_MESSAGE)).toContain('<p class="np-error" role="alert">');
  });
});
