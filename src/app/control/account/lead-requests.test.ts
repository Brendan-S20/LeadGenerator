import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LeadRequestsSection } from "./lead-requests";
import { REQUESTS_COPY } from "./lead-requests-copy";
import type { OwnerLead } from "@/app/_lib/leads/owner";

/**
 * The owner's own requests on /account (ll2 condition 5, INV-27): each
 * request as the visitor sent it, delete one (real deletion), mark it not a
 * request or undo that, and a CSV of all of them. Plain HTML forms posting to
 * server actions that act only on the signed-in owner's tenant.
 */

const ROWS: OwnerLead[] = [
  {
    id: "00000000-0000-4000-8000-000000000001",
    receivedAt: "2026-10-01T16:00:00.000Z",
    name: "Ana <b>Ruiz</b>",
    phone: "(616) 555-0142",
    email: "ana@example.com",
    message: "Leak over the kitchen",
    extra: { town_or_zip: "49503" },
    notRequest: false,
  },
  {
    id: "00000000-0000-4000-8000-000000000002",
    receivedAt: "2026-09-30T16:00:00.000Z",
    name: "Bo",
    phone: "6165550199",
    email: null,
    message: null,
    extra: {},
    notRequest: true,
  },
];

const noop = async () => undefined;
const render = (rows: OwnerLead[] | null) => {
  const el = LeadRequestsSection({ rows, deleteAction: noop, notRequestAction: noop });
  return el === null ? "" : renderToStaticMarkup(el);
};

describe("LeadRequestsSection", () => {
  it("renders nothing when there is no list (not visible, or no store)", () => {
    expect(render(null)).toBe("");
  });

  it("shows each request's fields, escaped, with a tel link, delete, the not-a-request toggle and the CSV link", () => {
    const html = render(ROWS);
    expect(html).toContain("Ana &lt;b&gt;Ruiz&lt;/b&gt;");
    expect(html).toContain('href="tel:6165550142"');
    expect(html).toContain("ana@example.com");
    expect(html).toContain("Leak over the kitchen");
    expect(html).toContain("49503");
    expect(html).toContain(REQUESTS_COPY.delete);
    expect(html).toContain(REQUESTS_COPY.markNotRequest);
    expect(html).toContain(REQUESTS_COPY.undoNotRequest);
    expect(html).toContain('href="/account/requests/csv"');
    expect(html).toContain(`value="${ROWS[0]!.id}"`);
  });

  it("an empty list says so and offers no CSV of nothing", () => {
    const html = render([]);
    expect(html).toContain(REQUESTS_COPY.none);
    expect(html).not.toContain("/account/requests/csv");
  });

  it("Delete takes two taps: the first opens a confirm holding the real Delete, with no new words", () => {
    const html = render(ROWS);
    // Each request's delete form sits inside a closed disclosure whose summary is the first "Delete".
    const blocks = html.match(/<details class="lead-delete"><summary[^>]*>Delete<\/summary><form[^>]*>[\s\S]*?<\/form><\/details>/g) ?? [];
    expect(blocks).toHaveLength(ROWS.length);
    for (const b of blocks) {
      expect(b).not.toContain(" open");
      expect(b).toMatch(/<button type="submit"[^>]*>Delete<\/button>/);
    }
    // No delete form outside a confirm.
    expect((html.match(/name="id"/g) ?? []).length).toBe(ROWS.length * 2);
  });
});
