import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { candidatesPath } from "@/lib/pipeline/discover/store";
import { listProspects } from "./prospects";
import {
  facts,
  generationRecord,
  makeOpsFixture,
  writeEmptyProspectDir,
  writePartialSite,
  writeProspect,
  writeSite,
  writeSiteFailure,
  writeSubscription,
  type OpsFixture,
} from "./testing";

const SECRET = "k".repeat(48);
const originalSecret = process.env.PREVIEW_SHARE_SECRET;

let fixture: OpsFixture;

beforeEach(async () => {
  fixture = makeOpsFixture();
  process.env.PREVIEW_SHARE_SECRET = SECRET;
});

afterEach(() => {
  fixture.cleanup();
  if (originalSecret === undefined) delete process.env.PREVIEW_SHARE_SECRET;
  else process.env.PREVIEW_SHARE_SECRET = originalSecret;
});

describe("listProspects", () => {
  it("is empty, not an error, when nothing has been created yet", async () => {
    expect(await listProspects(fixture.roots)).toEqual([]);
  });

  it("reads the business name and city from the prospect record", async () => {
    await writeProspect(fixture.roots, "testbed-roofing", {
      facts: facts({ displayName: "Testbed Roofing", city: "Ferndale" }),
    });
    const [row] = await listProspects(fixture.roots);
    expect(row?.slug).toBe("testbed-roofing");
    expect(row?.businessName).toBe("Testbed Roofing");
    expect(row?.city).toBe("Ferndale");
  });

  it("reports the four generation states from what the site store holds", async () => {
    await writeProspect(fixture.roots, "a-none");
    await writeProspect(fixture.roots, "b-ready");
    await writeSite(fixture.roots, "b-ready");
    await writeProspect(fixture.roots, "c-failed");
    await writeSiteFailure(fixture.roots, "c-failed", "QA gate failed: unsourced claim");
    await writeProspect(fixture.roots, "d-generating");
    await writePartialSite(fixture.roots, "d-generating");

    const bySlug = new Map((await listProspects(fixture.roots)).map((r) => [r.slug, r]));
    expect(bySlug.get("a-none")?.generation).toBe("none");
    expect(bySlug.get("b-ready")?.generation).toBe("ready");
    expect(bySlug.get("c-failed")?.generation).toBe("failed");
    expect(bySlug.get("c-failed")?.failure?.error).toContain("unsourced claim");
    expect(bySlug.get("d-generating")?.generation).toBe("generating");
  });

  it("carries cost, duration, page count and the QA verdict where a generation record holds them", async () => {
    await writeProspect(fixture.roots, "measured");
    await writeSite(fixture.roots, "measured", {
      pages: { "/": "<html></html>", "/services": "<html></html>", "/contact": "<html></html>" },
      generation: generationRecord({ channel: "api", costUsd: 0.1234, ms: 9042 }),
    });
    const [row] = await listProspects(fixture.roots);
    expect(row?.channel).toBe("api");
    expect(row?.costUsd).toBe(0.1234);
    expect(row?.ms).toBe(9042);
    expect(row?.pageCount).toBe(3);
    expect(row?.qaPassed).toBe(true);
  });

  it("leaves cost and duration null rather than zero when nothing recorded them", async () => {
    // A zero would read as a measurement. The live run is still unmeasured
    // (STATE.md), and this page must not be the place that invents a number.
    await writeProspect(fixture.roots, "unmeasured");
    const [row] = await listProspects(fixture.roots);
    expect(row?.costUsd).toBeNull();
    expect(row?.ms).toBeNull();
    expect(row?.qaPassed).toBeNull();
    expect(row?.pageCount).toBeNull();
  });

  it("joins the subscription state for the same slug", async () => {
    await writeProspect(fixture.roots, "claimed-one");
    await writeSubscription(fixture.roots, { slug: "claimed-one", state: "active" });
    await writeProspect(fixture.roots, "unclaimed-one");

    const bySlug = new Map((await listProspects(fixture.roots)).map((r) => [r.slug, r]));
    expect(bySlug.get("claimed-one")?.subscriptionState).toBe("active");
    expect(bySlug.get("unclaimed-one")?.subscriptionState).toBe("none");
  });

  it("mints a preview link per slug, and says so plainly when the secret is unset", async () => {
    await writeProspect(fixture.roots, "linkable");
    const [withSecret] = await listProspects(fixture.roots);
    expect(withSecret?.previewLink.status).toBe("ready");
    if (withSecret?.previewLink.status === "ready") {
      expect(withSecret.previewLink.url).toContain("linkable.");
      expect(withSecret.previewLink.url).toContain("?k=");
    }

    delete process.env.PREVIEW_SHARE_SECRET;
    const [without] = await listProspects(fixture.roots);
    expect(without?.previewLink.status).toBe("no_secret");
  });

  it("lists a broken record as a row with an error instead of failing the whole page", async () => {
    await writeProspect(fixture.roots, "aaa-good");
    await writeProspect(fixture.roots, "zzz-broken", { raw: "{ not json" });

    const rows = await listProspects(fixture.roots);
    expect(rows).toHaveLength(2);
    const broken = rows.find((r) => r.slug === "zzz-broken");
    expect(broken?.businessName).toBeNull();
    expect(broken?.error).not.toBeNull();
    expect(rows.find((r) => r.slug === "aaa-good")?.businessName).toBe("Testbed Roofing");
  });

  it("lists a directory with no facts.json and names it as not a record", async () => {
    await writeEmptyProspectDir(fixture.roots, "half-made");
    const [row] = await listProspects(fixture.roots);
    expect(row?.slug).toBe("half-made");
    expect(row?.error).toContain("facts.json");
  });

  it("labels a candidates-only slug crawl only, not unreadable and not an error", async () => {
    const file = candidatesPath("op-crawl001", fixture.roots.prospectsRoot);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, "{}", "utf8");
    const [row] = await listProspects(fixture.roots);
    expect(row?.slug).toBe("op-crawl001");
    expect(row?.record).toBe("crawl_only");
    expect(row?.error).toBeNull();
    expect(row?.businessName).toBeNull();
    expect(row?.generation).toBe("none");
  });

  it("names the record state of every row: record, unreadable, missing", async () => {
    await writeProspect(fixture.roots, "a-good");
    await writeProspect(fixture.roots, "b-broken", { raw: "{ not json" });
    await writeEmptyProspectDir(fixture.roots, "c-empty");
    const bySlug = new Map((await listProspects(fixture.roots)).map((r) => [r.slug, r]));
    expect(bySlug.get("a-good")?.record).toBe("record");
    expect(bySlug.get("b-broken")?.record).toBe("unreadable");
    expect(bySlug.get("c-empty")?.record).toBe("missing");
  });

  it("reports the vertical only when a plan records one, never a guess", async () => {
    await writeProspect(fixture.roots, "no-plan");
    await writeProspect(fixture.roots, "with-plan", {
      plan: {
        tone: "plainspoken",
        theme: "foundry",
        pack: "trades_replacement",
        pages: [{ path: "/", title: "Home", navLabel: "Home", purpose: "convert", sections: ["hero"] }],
      },
    });
    const bySlug = new Map((await listProspects(fixture.roots)).map((r) => [r.slug, r]));
    expect(bySlug.get("no-plan")?.vertical).toBeNull();
    expect(bySlug.get("with-plan")?.vertical).toBe("trades_replacement");
  });
});
