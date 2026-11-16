import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mintOperatorSession, OPS_TOKEN_MIN_LENGTH } from "@/app/_lib/ops/gate";
import { makeOpsFixture, writeProspect, writeSite, type OpsFixture } from "@/app/_lib/ops/testing";
import { TEST_BACKEND } from "@/app/_lib/testing/store-backend";
import { discover } from "@/lib/pipeline/discover/discover";
import { DomainLimiter } from "@/lib/pipeline/discover/fetcher";
import { writeCandidates } from "@/lib/pipeline/discover/store";
import { fakeClock, siteTransport } from "@/lib/pipeline/discover/testing";
import { recordRegenerateDiscard } from "@/app/_lib/sites/store";
import { AUDIT_FAILED_BANNER } from "../../uploads/banners";

/**
 * The crawl detail page at its enforcement point: the page itself, called the
 * way the App Router calls it, with the cookie read and `notFound()` faked the
 * same way `require-operator.test.ts` fakes them. Asserting that `notFound()`
 * was thrown is asserting the 404.
 *
 * The gate test does not get skipped: this page lists a prospect's phone,
 * email and street.
 */

const shared = vi.hoisted(() => ({ cookie: undefined as string | undefined }));

vi.mock("next/headers", () => ({
  cookies: () =>
    Promise.resolve({
      get: (name: string) =>
        name === "nl_ops_session" && shared.cookie !== undefined ? { name, value: shared.cookie } : undefined,
    }),
  // Issue #195: no page-GET mark from the middleware, so a refusal is the
  // 404 these tests assert (the sign-in screen is require-operator.test.ts).
  headers: () => Promise.resolve(new Headers()),
}));

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

import OpsProspectDetailPage from "./page";

const TOKEN = "d".repeat(OPS_TOKEN_MIN_LENGTH);

function session(now: Date = new Date()): string {
  const s = mintOperatorSession({ now, env: { OPS_TOKEN: TOKEN } });
  if (s === null) throw new Error("expected a session");
  return s.value;
}
const HOST = "lakeshore-roofing.test";
const ENV_KEYS = [
  "OPS_TOKEN",
  "NORTHLIGHT_PROSPECTS_DIR",
  "NORTHLIGHT_SITES_DIR",
  "NORTHLIGHT_SUBSCRIPTIONS_DIR",
  "PREVIEW_SHARE_SECRET",
] as const;
const saved: Record<string, string | undefined> = {};

let fixture: OpsFixture;

beforeEach(async () => {
  for (const k of ENV_KEYS) saved[k] = process.env[k];
  fixture = makeOpsFixture();
  process.env.OPS_TOKEN = TOKEN;
  process.env.NORTHLIGHT_PROSPECTS_DIR = fixture.roots.prospectsRoot;
  process.env.NORTHLIGHT_SITES_DIR = fixture.roots.sitesRoot;
  process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR = fixture.roots.subscriptionsRoot;
  delete process.env.PREVIEW_SHARE_SECRET;
  shared.cookie = undefined;

  // A real crawl of a vendored fixture site through the discover module's own
  // transport double, landed by the store's own writer.
  const served = siteTransport("lakeshore-roofing", HOST);
  const result = await discover(`https://${HOST}/`, {
    transport: served.transport,
    clock: fakeClock(),
    limiter: new DomainLimiter(),
  });
  writeCandidates("lakeshore", result, fixture.roots.prospectsRoot);
  await writeProspect(fixture.roots, "lakeshore");
});

afterEach(() => {
  fixture.cleanup();
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

async function render(slug: string, q: Record<string, string> = {}): Promise<string> {
  const element = await OpsProspectDetailPage({
    params: Promise.resolve({ slug }),
    searchParams: Promise.resolve(q),
  });
  return renderToStaticMarkup(element);
}

describe("/ops/prospects/[slug] gate", () => {
  it("404s without the operator session, for a slug that exists", async () => {
    await expect(render("lakeshore")).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("404s the retired raw-token cookie shape, even carrying the right token", async () => {
    shared.cookie = TOKEN;
    await expect(render("lakeshore")).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("404s a tampered signature and an expired session", async () => {
    const v = session();
    shared.cookie = `${v.slice(0, -1)}${v.endsWith("A") ? "B" : "A"}`;
    await expect(render("lakeshore")).rejects.toThrow("NEXT_NOT_FOUND");
    shared.cookie = session(new Date(Date.now() - 13 * 60 * 60 * 1000));
    await expect(render("lakeshore")).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("404s when OPS_TOKEN is unset, even presenting a session minted before", async () => {
    shared.cookie = session();
    delete process.env.OPS_TOKEN;
    await expect(render("lakeshore")).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("404s a slug with neither file, the same refusal as no session", async () => {
    shared.cookie = session();
    await expect(render("nobody-here")).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(render("..")).rejects.toThrow("NEXT_NOT_FOUND");
  });
});

describe("/ops/prospects/[slug] content", () => {
  beforeEach(async () => {
    shared.cookie = session();
  });

  it("renders the prospect summary on the Site tab, and the candidates above the crawl log under Overview's Diagnostics (issue #170)", async () => {
    const site = await render("lakeshore", { tab: "site" });
    expect(site).toContain("Prospect record");
    expect(site).toContain("Testbed Roofing");
    const html = await render("lakeshore");
    const diagnostics = html.indexOf("Diagnostics");
    const candidates = html.indexOf("Crawl candidates");
    const log = html.indexOf("Crawl log");
    expect(diagnostics).toBeGreaterThan(-1);
    expect(candidates).toBeGreaterThan(diagnostics);
    expect(log).toBeGreaterThan(candidates);
    expect(html).toContain("Testbed Roofing");
  });

  it("renders values with method, source path and crawl date per field", async () => {
    const html = await render("lakeshore");
    expect(html).toContain("5865550142");
    expect(html).toContain("31200 Harper Ave");
    expect(html).toContain("mon tue wed thu fri 07:00 to 17:00");
    expect(html).toContain("json_ld");
    expect(html).toContain("/services/");
    expect(html).toContain("2026-09-23");
    expect(html).toContain("robots");
    expect(html).toContain("parsed");
  });

  it("never renders the crawled domain or a full source URL", async () => {
    const html = await render("lakeshore");
    expect(html).not.toContain(`https://${HOST}`);
    expect(html).not.toContain(`//${HOST}`);
    // The only place the host may appear is inside the email value, which is
    // an own-site fact the crawl admitted.
    expect(html.replaceAll(`office@${HOST}`, "")).not.toContain(HOST);
  });

  it("carries no write control: no form, no button, no POST", async () => {
    const html = (await render("lakeshore")).toLowerCase();
    expect(html).not.toContain("<form");
    expect(html).not.toContain("<button");
    expect(html).not.toContain("<input");
    expect(html).not.toContain("formaction");
    expect(html).not.toContain('method="post"');
  });

  it("links the stored site view only when a ready site exists, as a plain link", async () => {
    expect(await render("lakeshore")).toContain("No ready site is stored for this business.");
    await writeSite(fixture.roots, "lakeshore");
    const html = await render("lakeshore");
    expect(html).toContain('<a class="ops-btn ops-btn-s" href="/ops/prospects/lakeshore/site">View the stored site</a>');
    expect(html).not.toContain("No ready site is stored");
  });

  it("renders a candidates-only slug with a no-record note instead of a summary", async () => {
    const served = siteTransport("lakeshore-roofing", HOST);
    const result = await discover(`https://${HOST}/`, {
      transport: served.transport,
      clock: fakeClock(),
      limiter: new DomainLimiter(),
    });
    writeCandidates("crawl-only", result, fixture.roots.prospectsRoot);
    const html = (await render("crawl-only")) + (await render("crawl-only", { tab: "site" }));
    // The note names the backend's own notion of a record (src/app/_lib/ops/source.ts).
    expect(html).toContain(
      TEST_BACKEND === "postgres"
        ? "No prospect record in the live database for this slug."
        : "No <span class=\"ops-mono\">facts.json</span> for this slug",
    );
    expect(html).toContain("5865550142");
  });

  it("renders a schema failure as an error row with the error name, not the file and not a blank page", async () => {
    const dir = join(fixture.roots.prospectsRoot, "bad-crawl");
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "candidates.json"),
      JSON.stringify({ schemaVersion: 1, slug: "bad-crawl", domain: HOST, note: "Proudly the best in town" }),
      "utf8",
    );
    const html = await render("bad-crawl");
    expect(html).toContain("ZodError");
    expect(html).toContain("candidates.json");
    expect(html).not.toContain("Proudly the best");
    expect(html).not.toContain(HOST);
  });
});

describe("/ops/prospects/[slug] generation results (ADR-0023, ADR-0024)", () => {
  beforeEach(async () => {
    shared.cookie = session();
  });

  async function renderWith(slug: string, q: Record<string, string>): Promise<string> {
    const element = await OpsProspectDetailPage({ params: Promise.resolve({ slug }), searchParams: Promise.resolve(q) });
    return renderToStaticMarkup(element);
  }

  it("shows a swap with its spend and the notice outcome, and audit=failed beside it, never instead of it", async () => {
    const html = await renderWith("lakeshore", { gen: "promoted", spent: "0.4512", notice: "sent", audit: "failed" });
    expect(html).toContain("replaced the live site, which stayed up throughout");
    expect(html).toContain("Spent $0.45 on the model call.");
    expect(html).toContain("The customer was emailed that the site was rebuilt.");
    expect(html).toContain(AUDIT_FAILED_BANNER);
    expect(html.indexOf("Spent $0.45")).toBeLessThan(html.indexOf(AUDIT_FAILED_BANNER));
  });

  it("shows a discard with its spend, and a refusal as nothing spent", async () => {
    expect(await renderWith("lakeshore", { gen: "discarded_qa_failed", spent: "0.4700" })).toContain(
      "failed the QA gate and was discarded. The live site was not changed. Spent $0.47 on the model call.",
    );
    const refused = await renderWith("lakeshore", { gen: "refused_no_email_sender" });
    expect(refused).toContain("Refused before any model call.");
    expect(refused).toContain("Nothing was changed and nothing was spent.");
  });

  it("owner photos (ADR-0023 decision 7): the carried count and a takedown's outcome on a swap, the B1 discards and the new refusals each have a line", async () => {
    const swapped = await renderWith("lakeshore", { gen: "promoted", spent: "0.4512", notice: "sent", kept: "2", takedown: "sent" });
    expect(swapped).toContain("It carries the 2 owner photos the live site showed.");
    expect(swapped).toContain("A photo the owner asked to take down came off in the swap; it is logged on its grant and the owner was emailed that it is off.");
    expect(await renderWith("lakeshore", { gen: "promoted", spent: "0.4512", notice: "sent", takedown: "unlogged" })).toContain("its action_log row did NOT write");
    expect(await renderWith("lakeshore", { gen: "promoted", spent: "0.4512", notice: "sent", kept: "<b>" })).not.toContain("It carries");
    for (const [gen, words] of [
      ["discarded_owner_photo_unplaceable", "has no place for a photo the owner sent"],
      ["discarded_owner_photo_below_floor", "under the size floor"],
    ] as const) {
      const html = await renderWith("lakeshore", { gen, spent: "0.4700" });
      expect(html).toContain(words);
      expect(html).toContain("The live site was not changed and still shows the photo. Spent $0.47 on the model call.");
    }
    for (const reason of ["variants_unreadable", "unrequested_removal", "owner_ledger_pending", "owner_photo_below_floor"]) {
      const html = await renderWith("lakeshore", { gen: `refused_${reason}` });
      expect(html, reason).toContain("Refused before any model call.");
      expect(html, reason).toContain("Nothing was changed and nothing was spent.");
    }
    expect(await renderWith("lakeshore", { gen: "refused_owner_photos_served" })).not.toContain("Refused");
  });

  it("renders nothing for a result it never sends, and never prints a spend that is not a number", async () => {
    const html = await renderWith("lakeshore", { gen: "refused_<script>", spent: "1e9" });
    expect(html).not.toContain("Refused");
    const odd = await renderWith("lakeshore", { gen: "discarded_stale", spent: "<b>9</b>" });
    expect(odd).toContain("The spend was not reported.");
    expect(odd).not.toContain("<b>9</b>");
  });

  it("shows the last discarded regenerate from the store, with its reason and spend", async () => {
    await recordRegenerateDiscard(
      "lakeshore",
      {
        reason: "qa_failed",
        detail: "served-bytes gate, 1 blocker: pack theme-mismatch",
        costUsd: 0.4471,
        ms: 61000,
        startedAt: "2026-09-27T10:00:00.000Z",
        finishedAt: "2026-09-27T10:01:01.000Z",
      },
      fixture.roots,
    );
    const html = await renderWith("lakeshore", { tab: "site" });
    expect(html).toContain("Last discarded regenerate at 2026-09-27T10:01:01.000Z: the candidate failed the QA gate");
    expect(html).toContain("pack theme-mismatch");
    expect(html).toContain("spent $0.45, 61 s. The live site was not changed.");
  });

  it("reads ruling B1's two discards under their own reasons (CF3), never as a QA failure", async () => {
    for (const [reason, words] of [
      ["owner_photo_unplaceable", "the candidate had no place for a photo the owner sent that is on the live site"],
      ["owner_photo_below_floor", "because it is under the size floor of the place the candidate would draw it"],
    ] as const) {
      await recordRegenerateDiscard(
        "lakeshore",
        {
          reason,
          detail: "1 served owner photo (crew) would leave the site unasked: 11111111-1111-4111-8111-111111111111",
          costUsd: 0.4471,
          ms: 61000,
          startedAt: "2026-09-27T10:00:00.000Z",
          finishedAt: "2026-09-27T10:01:01.000Z",
        },
        fixture.roots,
      );
      const html = await renderWith("lakeshore", { tab: "site" });
      expect(html, reason).toContain(words);
      expect(html, reason).toContain("so the live site keeps the photo (1 served owner photo (crew) would leave the site unasked");
      expect(html, reason).not.toContain("failed the QA gate");
      expect(html, reason).not.toContain("a reason this console cannot read");
    }
  });
});
