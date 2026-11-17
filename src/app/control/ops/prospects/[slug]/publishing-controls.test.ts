import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { READINESS_APPLIES, type Readiness, type ReadinessCode } from "@/app/_lib/publish/outreach";
import { PublishingControls } from "./publishing-controls";
import { publishingBanner, READINESS_TEXT } from "./publishing-copy";

/** Issue #98: the Publishing block's readiness panel and forms, and the result lines. A `.ts` file so vitest collects it. */

function readiness(codes: ReadinessCode[], patch: Partial<Readiness> = {}): Readiness {
  const blockers = codes.map((code) => ({ code, ...READINESS_APPLIES[code] }));
  return {
    path: "outreach",
    status: "preview",
    ref: "v1",
    blockers,
    rules: [],
    outreachReady: !blockers.some((b) => b.outreach),
    ownerReady: !blockers.some((b) => b.owner),
    ...patch,
  };
}

const render = (props: Parameters<typeof PublishingControls>[0]) => renderToStaticMarkup(createElement(PublishingControls, props));

describe("PublishingControls", () => {
  it("a read-only session sees the dry run and no form", () => {
    const html = render({ slug: "alpha-roofing", readiness: readiness(["launch_hold", "qa_blocked"], { rules: ["INV-9 unsourced"] }), write: null, banner: null });
    expect(html).toContain(READINESS_TEXT.launch_hold);
    expect(html).toContain("INV-9 unsourced");
    expect(html).not.toContain("<form");
    expect(html).toContain("This session is read only.");
  });

  it("a write session gets both forms, each posting to the act route with the CSRF token and a typed slug", () => {
    const html = render({ slug: "alpha-roofing", readiness: readiness([], { status: "live" }), write: { csrf: "tok" }, banner: null });
    expect(html.match(/<form action="\/ops\/publishing\/act" method="post">/g)).toHaveLength(2);
    expect(html.match(/name="csrf" value="tok"/g)).toHaveLength(2);
    expect(html.match(/name="typedSlug"/g)).toHaveLength(2);
    expect(html).toContain('value="operator_hold"');
    expect(html).toContain('value="owner_takedown_request"');
    expect(html).not.toMatch(/<button[^>]*disabled[^>]*>Take offline/);
  });

  it("issue #251: take offline stays open on a paused site, and says it records the reason over a resume", () => {
    const html = render({ slug: "alpha-roofing", readiness: readiness([], { status: "paused" }), write: { csrf: "tok" }, banner: null });
    expect(html).not.toMatch(/<button[^>]*disabled[^>]*>Take offline/);
    expect(html).toContain("The site is already offline. This records the reason, so it stays offline when the plan resumes.");
  });

  it("take offline is disabled when the site is not live", () => {
    const html = render({ slug: "alpha-roofing", readiness: readiness([]), write: { csrf: "tok" }, banner: null });
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Take offline/);
  });
});

describe("publishingBanner", () => {
  it("reads refusals by code and the fixed results, and ignores the unknown", () => {
    expect(publishingBanner("refused_launch_hold")).toBe(`Not published. ${READINESS_TEXT.launch_hold}`);
    expect(publishingBanner("published_outreach")).toMatch(/^Published as an outreach site/);
    expect(publishingBanner("offline_owner_takedown_request", "failed")).toMatch(/could not be closed/);
    expect(publishingBanner("refused_nonsense")).toBeNull();
    expect(publishingBanner("<script>")).toBeNull();
    expect(publishingBanner(undefined)).toBeNull();
  });
});
