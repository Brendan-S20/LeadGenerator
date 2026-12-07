import { loadSubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import { defaultPublishSource, gatePublishable, pagesDigest, publishInputsOf, type PublishableSite } from "@/app/_lib/publish/pages";
import type { ServedGateAuditSource } from "@/app/_lib/ops/served-gate-audit";
import { factsDigest, type StoredSiteInputs } from "@/app/_lib/sites/inputs";
import { renderFromInputs } from "@/app/_lib/sites/render";
import type { CommandServiceTable, LandingPageRow } from "@/lib/providers/db";
import { isDbError } from "@/lib/providers/db/errors";
import { LANDING_PATH, LANDING_PATH_MAX } from "@/lib/providers/db/command-service";
import { pageCapViolations, type PageIdentity } from "@/lib/seo";
import { SitePage, type BusinessFacts } from "@/lib/schemas/site";
import { commandPlanAllows, commandServiceOn, commandServiceStore } from "./store";

/**
 * Issue #70: an ad landing page, one service and one area, at its own
 * `/go/<service>-<area>` path. Served, not stored (as the offer banner and
 * the gallery, ADR-0037 and ADR-0040): the page is built per request from the
 * served version's stored inputs and the landing row, so a regenerate carries
 * it with no extra step and a retired row stops it at once.
 *
 *   - Copy: the sections of the site's own page for that service, already
 *     written and gated from the facts on record. The title names the service
 *     and the area, both read from the facts. No model call, no new claim
 *     (INV-9).
 *   - Menu: the page is not in the plan's page list, and the renderer draws
 *     the menu from that list, so no menu links to it. No tenant sitemap
 *     exists; when one ships it lists the plan's pages, which excludes it.
 *   - Page cap: it is checked as a page beside the site's own (`pageCapViolations`
 *     at the tenant's tier) when an operator makes it, and the text gate
 *     checks the cap again at every serve, with this page in the set. It
 *     counts against neither the service page total (#497) nor the town page
 *     total (#493); its service and area must still be among the tier's first
 *     services and towns. At serve time a page past that stops alone (#500);
 *     making a new one still needs every live page within the cap.
 *   - QA: the whole site with the page added goes through the publish gate
 *     (`gatePublishable`, which is the served-bytes gate with the owner photo
 *     rule), at make time and at every serve. A page that fails is not served.
 *   - Robots: noindex, nofollow always (`LANDING_PAGES_INDEXABLE`, false),
 *     until Brendan says otherwise on the PR.
 *
 * Command only, on an active or past-due plan. Nothing serves while
 * COMMAND_SERVICE_ENABLED or CONTACT_INBOX_LIVE is false (`commandServiceOn`),
 * so a page never serves that /account does not list to the owner.
 */

export const LANDING_PAGES_INDEXABLE = false as boolean;

const slugOf = (value: string) =>
  value
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

/** `/go/roof-repair-holland`, cut to fit the path cap at a word boundary. */
export function landingPathFor(serviceName: string, areaName: string): string | null {
  let tail = `${slugOf(serviceName)}-${slugOf(areaName)}`.replace(/^-+|-+$/g, "");
  const room = LANDING_PATH_MAX - "/go/".length;
  if (tail.length > room) tail = tail.slice(0, room).replace(/-[^-]*$/, "");
  const path = `/go/${tail}`;
  return LANDING_PATH.test(path) ? path : null;
}

/** The site's own page for this service: the first whose path or title names it. */
function servicePageFor(inputs: StoredSiteInputs, serviceName: string): SitePage | null {
  const want = slugOf(serviceName);
  if (want === "") return null;
  const names = (page: SitePage) => {
    const spec = inputs.plan.pages.find((p) => p.path === page.path);
    return slugOf([page.path, page.title, spec?.navLabel ?? ""].join(" "));
  };
  const hit = inputs.pages.find((page) => page.path !== "/" && new RegExp(`(^|-)${want.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|-)`).test(names(page)));
  return hit ?? null;
}

export type LandingBuildRefusal = "no_service" | "no_area" | "no_service_page" | "bad_path" | "invalid";

/** The landing page as a SitePage, from the stored inputs and the facts on record. */
export function buildLandingPage(
  inputs: StoredSiteInputs,
  facts: BusinessFacts,
  landing: Pick<LandingPageRow, "path" | "serviceName" | "areaName">,
): { readonly ok: true; readonly page: SitePage } | { readonly ok: false; readonly reason: LandingBuildRefusal } {
  const service = facts.services.find((s) => s.name.trim().toLowerCase() === landing.serviceName.trim().toLowerCase());
  if (!service) return { ok: false, reason: "no_service" };
  const area = facts.serviceArea.find((a) => a.trim().toLowerCase() === landing.areaName.trim().toLowerCase());
  if (!area) return { ok: false, reason: "no_area" };
  if (!LANDING_PATH.test(landing.path) || inputs.pages.some((p) => p.path === landing.path)) return { ok: false, reason: "bad_path" };
  const source = servicePageFor(inputs, service.name);
  if (!source) return { ok: false, reason: "no_service_page" };
  const base = `${service.name} in ${area}`;
  const title = `${base} | ${facts.displayName}`.length <= 70 ? `${base} | ${facts.displayName}` : base.slice(0, 70);
  const parsed = SitePage.safeParse({ path: landing.path, title, metaDescription: source.metaDescription, sections: source.sections });
  return parsed.success ? { ok: true, page: parsed.data } : { ok: false, reason: "invalid" };
}

/**
 * The stored inputs with the landing page added to the pages, and the plan's
 * page list (the menu) unchanged. The tier is the tenant's plan today, so the
 * gate's page cap is Command's even on a version first built on a smaller plan.
 */
export function withLandingPage(inputs: StoredSiteInputs, page: SitePage, tier: "foundation" | "growth" | "command"): StoredSiteInputs {
  return { ...inputs, pages: [...inputs.pages, page], tier };
}

/** Every page the site shows plus every landing page, as the page cap counts them. */
export function landingCapViolations(inputs: StoredSiteInputs, facts: BusinessFacts, landings: readonly Pick<LandingPageRow, "path" | "serviceName" | "areaName">[], tier: string | null) {
  const extra: PageIdentity[] = landings.map((l) => ({ path: l.path, title: `${l.serviceName} in ${l.areaName}` }));
  return pageCapViolations([...inputs.pages, ...extra], facts, tier, new Set(landings.map((l) => l.path)));
}

/**
 * Issue #500: the violations that stop the page at `path` serving: its own,
 * the site's own pages' and the totals. Another landing page's own violation
 * stops only that page.
 */
export function landingServeViolations(inputs: StoredSiteInputs, facts: BusinessFacts, path: string, landings: Parameters<typeof landingCapViolations>[2], tier: string | null) {
  const others = new Set(landings.map((l) => l.path).filter((p) => p !== path));
  return landingCapViolations(inputs, facts, landings, tier).filter((v) => !others.has(v.path));
}

export type LandingRenderResult =
  | { readonly ok: true; readonly html: string; readonly site: PublishableSite }
  | { readonly ok: false; readonly reason: LandingBuildRefusal | "no_site" | "facts_changed" | "qa_blocked"; readonly rules?: readonly string[] };

/**
 * Renders the site with the landing page added and gates every document.
 * `surface` picks the inputs: the served version as stored (the preview
 * host), or its publish render (banner off, publish surface).
 */
export async function renderLanding(
  slug: string,
  landing: Pick<LandingPageRow, "path" | "serviceName" | "areaName">,
  surface: "preview" | "publish",
  source: ServedGateAuditSource = defaultPublishSource(),
  tier: "foundation" | "growth" | "command" = "command",
  /** Every live landing page of the tenant, for the page cap. Omitted, only this one counts. */
  all: readonly Pick<LandingPageRow, "path" | "serviceName" | "areaName">[] = [landing],
): Promise<LandingRenderResult> {
  const record = await source.prospect(slug);
  const served = record ? await source.served(slug) : null;
  if (!record || !served?.inputs) return { ok: false, reason: "no_site" };
  if (served.inputs.factsSha256 !== factsDigest(record.facts)) return { ok: false, reason: "facts_changed" };
  const inputs = surface === "publish" ? publishInputsOf(served.inputs) : served.inputs;
  const built = buildLandingPage(inputs, record.facts, landing);
  if (!built.ok) return built;
  if (landingServeViolations(served.inputs, record.facts, landing.path, all, tier).length > 0) return { ok: false, reason: "qa_blocked", rules: ["page-cap"] };
  const extended = withLandingPage(inputs, built.page, tier);
  const pages = renderFromInputs(extended, { facts: record.facts, ...(record.proof ? { proof: record.proof } : {}) });
  const site: PublishableSite = {
    ref: served.ref,
    channel: served.generation.channel,
    inputs: extended,
    record,
    pages,
    index: extended.pages.map((p) => ({ path: p.path, title: p.title })),
    sha256: pagesDigest(pages),
    landingPaths: new Set([landing.path]),
  };
  const gate = await gatePublishable(slug, site, source);
  if (!gate.passed) return { ok: false, reason: "qa_blocked", rules: gate.rules };
  const html = pages[landing.path];
  return html === undefined ? { ok: false, reason: "invalid" } : { ok: true, html, site };
}

export interface LandingServeDeps {
  readonly enabled?: boolean;
  readonly table?: CommandServiceTable;
  readonly subscription?: (slug: string) => Promise<Pick<SubscriptionRecord, "state" | "tier">>;
  readonly source?: ServedGateAuditSource;
}

/**
 * The landing page document for a tenant path, or null for "not a landing
 * page here" (the caller answers its 404). Only `/go/` paths are looked up.
 */
export async function landingDocument(slug: string, path: string, surface: "preview" | "publish", deps: LandingServeDeps = {}): Promise<string | null> {
  // Served only while the owner can also see it listed in /account, which needs the inbox live too (Product follow-up on #121).
  if (!(deps.enabled ?? commandServiceOn()) || !path.startsWith("/go/") || !LANDING_PATH.test(path)) return null;
  try {
    const subscription = await (deps.subscription ?? loadSubscription)(slug);
    if (!commandPlanAllows(subscription)) return null;
    const all = await (deps.table ?? commandServiceStore()).listLandingPages(slug);
    const landing = all.find((l) => l.path === path);
    if (!landing) return null;
    // The cap reads every live landing page at serve time too; another page's own violation does not stop this one (#500).
    const rendered = await renderLanding(slug, landing, surface, deps.source, subscription.tier ?? "command", all);
    return rendered.ok ? rendered.html : null;
  } catch {
    return null;
  }
}

export type LandingCreateRefusal = LandingBuildRefusal | "not_command" | "no_site" | "facts_changed" | "cap" | "qa_blocked" | "taken" | "failed";

/** An operator makes a landing page on the owner's request. Allowed while the flag is off, so the process can be rehearsed; it serves only once the flag is on. */
export async function createLandingPage(
  slug: string,
  input: { readonly serviceName: string; readonly areaName: string; readonly requestNote: string; readonly by: string; readonly at: Date },
  deps: LandingServeDeps = {},
): Promise<{ readonly ok: true; readonly landing: LandingPageRow } | { readonly ok: false; readonly reason: LandingCreateRefusal; readonly rules?: readonly string[] }> {
  const path = landingPathFor(input.serviceName, input.areaName);
  if (path === null) return { ok: false, reason: "bad_path" };
  const table = deps.table ?? commandServiceStore();
  const source = deps.source ?? defaultPublishSource();
  try {
    const subscription = await (deps.subscription ?? loadSubscription)(slug);
    if (!commandPlanAllows(subscription)) return { ok: false, reason: "not_command" };
    const record = await source.prospect(slug);
    const served = record ? await source.served(slug) : null;
    if (!record || !served?.inputs) return { ok: false, reason: "no_site" };
    const existing = await table.listLandingPages(slug);
    if (existing.some((l) => l.path === path)) return { ok: false, reason: "taken" };
    const candidate = { path, serviceName: input.serviceName.trim(), areaName: input.areaName.trim() };
    if (landingCapViolations(served.inputs, record.facts, [...existing, candidate], subscription.tier).length > 0) return { ok: false, reason: "cap" };
    const rendered = await renderLanding(slug, candidate, "publish", source, subscription.tier ?? "command");
    if (!rendered.ok) return { ok: false, reason: rendered.reason, ...(rendered.rules ? { rules: rendered.rules } : {}) };
    const landing = await table.addLandingPage(slug, { ...candidate, requestNote: input.requestNote, by: input.by, at: input.at });
    return { ok: true, landing };
  } catch (error) {
    if (isDbError(error) && error.kind === "conflict") return { ok: false, reason: "taken" };
    if (isDbError(error) && error.kind === "invalid_request") return { ok: false, reason: "invalid" };
    return { ok: false, reason: "failed" };
  }
}
