import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { emptySubscription } from "@/app/_lib/billing/store";
import { TenantExtrasSection } from "@/app/control/ops/prospects/[slug]/sections";
import type { LedgerRow } from "./customer-write";
import { loadTenantExtras, type TenantExtrasDeps } from "./tenant-detail";

/**
 * Compliance kk31, recommended: the /ops prospect view shows the practice
 * area (the approved label and value), and, when an import set it, the source
 * the operator named and the operator, read from that import's
 * `prospect.practice_area` ops_audit row. Names only, never page content;
 * "not set" when the record has no area.
 */

const SLUG = "pb-books";
const AT = "2026-10-01T09:00:00.000Z";
const row = (detail: Record<string, unknown>, at = AT): LedgerRow => ({ action: "prospect.practice_area", target: SLUG, detail, at });

function deps(over: Partial<TenantExtrasDeps>): TenantExtrasDeps {
  return {
    backend: "postgres",
    ownerByStatus: async () => [],
    siteActions: async () => [],
    stockBySlug: async () => [],
    subscription: async (s) => emptySubscription(s),
    ...over,
  };
}

const render = (extras: Awaited<ReturnType<typeof loadTenantExtras>>) =>
  renderToStaticMarkup(createElement(TenantExtrasSection, { slug: SLUG, extras }));

describe("the practice area on the ops prospect view", () => {
  it("shows the approved label and value, and the import's source and operator from ops_audit", async () => {
    let asked: unknown = null;
    const extras = await loadTenantExtras(SLUG, deps({
      practiceArea: async () => "bookkeeping",
      ledger: {
        list: async (input) => {
          asked = input;
          return [row({ field: "practiceArea", value: "law", source: "State Bar of Michigan directory", operator: "Old Hand" }, "2026-09-30T09:00:00.000Z"), row({ field: "practiceArea", value: "bookkeeping", source: "LARA", operator: "Brendan North" })];
        },
      },
    }));
    expect(asked).toMatchObject({ actions: ["prospect.practice_area"], target: SLUG });
    // An audit row written before 0031 names "LARA"; it reads as the state-neutral name (issue #40).
    expect(extras.practiceArea).toEqual({ label: "Bookkeeping", audit: { kind: "recorded", source: "State licensing agency lookup", operator: "Brendan North", at: AT } });
    const html = render(extras);
    expect(html).toContain("Type of business");
    expect(html).toContain("Bookkeeping");
    expect(html).toContain("State licensing agency lookup");
    expect(html).toContain("Brendan North");
    expect(html).not.toContain("Old Hand");
  });

  it('"not set" when the record has no area, and no audit read is needed', async () => {
    const extras = await loadTenantExtras(SLUG, deps({ practiceArea: async () => null, ledger: { list: async () => Promise.reject(new Error("unused")) } }));
    expect(extras.practiceArea).toEqual({ label: null, audit: { kind: "none" } });
    expect(render(extras)).toContain("not set");
  });

  it("names a source only from the closed list: anything else in a row reads as unrecognized, never printed", async () => {
    const extras = await loadTenantExtras(SLUG, deps({
      practiceArea: async () => "consulting",
      ledger: { list: async () => [row({ field: "practiceArea", value: "consulting", source: "<b>pasted page text</b>", operator: "Brendan North" })] },
    }));
    const html = render(extras);
    expect(html).not.toContain("pasted page text");
    expect(html).toContain("unrecognized source");
  });

  it("says plainly when no import row records this value, when the audit is not modeled, and when it could not be read", async () => {
    const none = await loadTenantExtras(SLUG, deps({ practiceArea: async () => "accounting", ledger: { list: async () => [] } }));
    expect(none.practiceArea?.audit).toEqual({ kind: "none" });
    expect(render(none)).toContain("no import record for this value");

    const files = await loadTenantExtras(SLUG, deps({ backend: "files", practiceArea: async () => "accounting", ledger: null }));
    expect(files.practiceArea?.audit).toEqual({ kind: "not_modeled" });
    expect(render(files)).toContain("not modeled in files mode");

    const broken = await loadTenantExtras(SLUG, deps({ practiceArea: async () => "accounting", ledger: { list: async () => Promise.reject(new Error("down")) } }));
    expect(broken.practiceArea?.audit).toEqual({ kind: "unread" });
    expect(render(broken)).toContain("could not be read");
  });
});
