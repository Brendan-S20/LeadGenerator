import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TEST_BACKEND } from "@/app/_lib/testing/store-backend";
import { currentOpsSourceLabels, opsSourceLabels, sourceText, type OpsSourceLabels } from "./source";
import { SourceText } from "./source-text";

/**
 * The back house's source labels. Files mode keeps the wording the console
 * shipped with, pinned here verbatim; postgres mode must not claim a file
 * store for anything the database now holds.
 */

const text = (labels: OpsSourceLabels): string =>
  Object.values(labels)
    .map((v) => (typeof v === "string" ? v : sourceText(v as OpsSourceLabels["overviewCounts"])))
    .join("\n");

describe("ops source labels", () => {
  it("files mode keeps today's wording", () => {
    const files = opsSourceLabels("files");
    expect(files.overviewBadge).toBe("Read only. Phase 1 file stores.");
    expect(sourceText(files.overviewCounts)).toBe("Every number here counts files in data/, nothing more.");
    expect(sourceText(files.prospectsEmptySource)).toBe("Source: data/prospects/.");
    expect(sourceText(files.prospectsSource)).toBe(
      "Source: data/prospects/, joined to data/sites/ for generation state and data/subscriptions/ for the claim.",
    );
    expect(files.prospectsEmpty).toBe("No prospect records on disk.");
    expect(sourceText(files.prospectNoRecord)).toBe("No facts.json for this slug.");
  });

  it("postgres mode names the live database and never the file stores", () => {
    const pg = opsSourceLabels("postgres");
    expect(pg.overviewBadge).toMatch(/live database/i);
    expect(sourceText(pg.overviewCounts)).toMatch(/^Every number here counts rows in the live database/);
    for (const line of [pg.prospectsSource, pg.prospectsEmptySource, pg.subscriptionsSource, pg.interestSource]) {
      expect(sourceText(line)).toMatch(/^Source: the live database/);
    }
    const all = text(pg);
    expect(all).not.toMatch(/file stores/);
    expect(all).not.toMatch(/counts files in/);
    expect(all).not.toMatch(/on disk/);
    expect(all).not.toMatch(/Source: data\//);
    expect(all).not.toMatch(/facts\.json/);
  });

  it("postgres mode still says which things stay on this host's disk", () => {
    const pg = opsSourceLabels("postgres");
    expect(sourceText(pg.overviewCounts)).toMatch(/crawl-only prospects and the outbox/);
    expect(sourceText(pg.prospectsSource)).toMatch(/candidates\.json files in data\/prospects\//);
  });

  it("follows DATA_BACKEND, as the stores do", () => {
    expect(currentOpsSourceLabels().backend).toBe(TEST_BACKEND);
  });

  it("renders mono segments in the monospace face and text as text", () => {
    const html = renderToStaticMarkup(SourceText({ line: opsSourceLabels("files").prospectsEmptySource }));
    expect(html).toBe('Source: <span class="ops-mono">data/prospects/</span>.');
  });
});
