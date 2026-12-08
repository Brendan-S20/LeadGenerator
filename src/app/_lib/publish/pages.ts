import { createHash } from "node:crypto";
import type { Finding } from "@/lib/pipeline/qa";
import { selectDataBackend } from "@/app/_lib/data-backend";
import { auditSourceFor, liveOwnerMap, ruleLabel, type ServedGateAuditSource } from "@/app/_lib/ops/served-gate-audit";
import { gateOwnerPhotos } from "@/app/_lib/photos/promote";
import { factsDigest, ownerMapOf, type StoredSiteInputs } from "@/app/_lib/sites/inputs";
import { renderFromInputs } from "@/app/_lib/sites/render";
import { gateServedBytes } from "@/app/_lib/sites/served-gate";
import type { ProspectRecord } from "@/app/_lib/sites/store";
import { fixtureCopyCheck } from "./fixture-copy";

/**
 * The pages that publish (ADR-0034 decision 2). One function makes them, and
 * the owner's review, the QA gate and the public host all read it, so what
 * the owner confirmed, what the gate passed and what a visitor gets are the
 * same bytes:
 *
 *   the served version's stored inputs, rendered by `renderFromInputs` with
 *   `previewBanner: false` and `surface: "publish"`, against the tenant's
 *   record, only while the record's facts are the ones the version was built
 *   from (`inputs.factsSha256`, the same check the confirm step makes).
 *
 * With the banner off the renderer writes no "CustomerReady Preview" line, no
 * claim block and no robots meta. Robots is decided at serve time
 * (`withRobotsMeta`), never baked into the bytes the owner reviewed.
 *
 * The gate is the served-bytes gate (`gateServedBytes`, or `gateOwnerPhotos`
 * with the live owner map when the version places owner photos, exactly as
 * the served-gate audit runs it), on the publish surface, so every publish
 * rule applies: no invented composite review (16 CFR Part 465), no sample
 * (SG1), and the INV-11 state rules. Any blocker stops the publish.
 * Beside it, issue #439's fixture-copy check (`./fixture-copy.ts`): a page
 * carrying a fixture's sentences that are not the tenant's own facts blocks
 * with rule `fixture_copy`.
 */

export type PublishableRead =
  | { readonly ok: true; readonly site: PublishableSite }
  | { readonly ok: false; readonly reason: "no_record" | "no_site" | "no_inputs" | "facts_changed" | "read_failed" };

export interface PublishableSite {
  /** The served version (`ServedSite.ref`). */
  readonly ref: string;
  /** The served version's generation channel (`GenerationRecord.channel`). */
  readonly channel: string;
  readonly inputs: StoredSiteInputs;
  readonly record: ProspectRecord;
  /** Every page, as it publishes, by path. */
  readonly pages: Readonly<Record<string, string>>;
  /** Page paths and titles in the site's own order. */
  readonly index: ReadonlyArray<{ readonly path: string; readonly title: string }>;
  readonly sha256: string;
  /** Set only by the command-service landing render: which of the pages are its ad landing pages. */
  readonly landingPaths?: ReadonlySet<string>;
}

/** The publish render of a version's inputs: banner off, publish surface, nothing else changed. */
export function publishInputsOf(inputs: StoredSiteInputs): StoredSiteInputs {
  return { ...inputs, surface: "publish", previewBanner: false };
}

/** sha256 hex over every page, path order, each as path, NUL, bytes, NUL. */
export function pagesDigest(pages: Readonly<Record<string, string>>): string {
  const hash = createHash("sha256");
  for (const path of Object.keys(pages).sort()) hash.update(path).update("\0").update(pages[path] ?? "").update("\0");
  return hash.digest("hex");
}

export function defaultPublishSource(): ServedGateAuditSource {
  return auditSourceFor(selectDataBackend());
}

export interface PublishableReadOptions {
  /**
   * Issue #520, the public host only: when the record holds facts newer than
   * the version's, render the version with the facts it was built from
   * (`inputs.builtFacts`, checked against `factsSha256`) instead of refusing.
   * Those are the facts the owner confirmed when it went live; the newer ones
   * wait for the owner's confirmation and never render here. The owner's
   * review and the publish step leave this off, so they still refuse.
   */
  readonly servedVersionFacts?: boolean;
}

export async function readPublishable(
  slug: string,
  source: ServedGateAuditSource = defaultPublishSource(),
  options: PublishableReadOptions = {},
): Promise<PublishableRead> {
  try {
    const current = await source.prospect(slug);
    if (!current) return { ok: false, reason: "no_record" };
    const served = await source.served(slug);
    if (!served) return { ok: false, reason: "no_site" };
    if (!served.inputs) return { ok: false, reason: "no_inputs" };
    let record = current;
    if (served.inputs.factsSha256 !== factsDigest(current.facts)) {
      const built = served.inputs.builtFacts;
      if (!options.servedVersionFacts || !built || factsDigest(built) !== served.inputs.factsSha256) return { ok: false, reason: "facts_changed" };
      record = { ...current, facts: built };
    }
    const inputs = publishInputsOf(served.inputs);
    const pages = renderFromInputs(inputs, { facts: record.facts, ...(record.proof ? { proof: record.proof } : {}) });
    return {
      ok: true,
      site: {
        ref: served.ref,
        channel: served.generation.channel,
        inputs,
        record,
        pages,
        index: inputs.pages.map((p) => ({ path: p.path, title: p.title })),
        sha256: pagesDigest(pages),
      },
    };
  } catch {
    return { ok: false, reason: "read_failed" };
  }
}

export interface PublishGateResult {
  readonly passed: boolean;
  /** Blocker rule ids, printable labels only, each once. Never finding text. */
  readonly rules: readonly string[];
}

export async function gatePublishable(slug: string, site: PublishableSite, source: ServedGateAuditSource = defaultPublishSource()): Promise<PublishGateResult> {
  const { inputs, pages, record } = site;
  const landing = site.landingPaths ? { landingPaths: site.landingPaths } : {};
  const media = source.stockMedia ? await source.stockMedia(slug) : undefined;
  const stored = ownerMapOf(inputs);
  let findings: readonly Finding[];
  let passed: boolean;
  if (Object.keys(stored).length > 0) {
    const live = await liveOwnerMap(slug, stored, source.ownerTables());
    const gated = gateOwnerPhotos({ inputs, pages, record, map: live.map, rows: live.rows, ...(media ? { media } : {}), ...landing });
    findings = gated.qa.findings;
    passed = gated.passed;
  } else {
    const gated = gateServedBytes({ inputs, pages, facts: record.facts, ...(record.proof ? { proof: record.proof } : {}), ...(media ? { media } : {}), ...landing });
    findings = gated.qa.findings;
    passed = gated.passed;
  }
  const rules = [...new Set(findings.filter((f) => f.severity === "blocker").map((f) => ruleLabel(f.rule)))];
  // Issue #439: no fixture's copy goes public under another tenant's name.
  const fixture = fixtureCopyCheck(slug, pages, record.facts);
  if (!fixture.ok) {
    passed = false;
    if (!rules.includes(fixture.rule)) rules.unshift(fixture.rule);
  }
  return { passed, rules: rules.slice(0, 50) };
}

const ROBOTS_NOINDEX = '<meta name="robots" content="noindex, nofollow">';

/**
 * The served document with its robots meta. Not indexable: a noindex meta
 * right after the charset, the second lock beside the header. Indexable: the
 * bytes as reviewed.
 */
export function withRobotsMeta(html: string, indexable: boolean): string {
  if (indexable || html.includes(ROBOTS_NOINDEX)) return html;
  const at = html.indexOf('<meta charset="utf-8">');
  if (at === -1) return html.replace("<head>", `<head>\n${ROBOTS_NOINDEX}`);
  const end = at + '<meta charset="utf-8">'.length;
  return `${html.slice(0, end)}\n${ROBOTS_NOINDEX}${html.slice(end)}`;
}
