import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { NextResponse, type NextRequest } from "next/server";
import { selectDataBackend, storeDb, type DataBackend } from "@/app/_lib/data-backend";
import { tenantClaimed } from "@/app/_lib/sites/claimed";
import { defaultStockPort } from "@/app/_lib/media/stock-port";
import { watchedReplyTo } from "@/app/_lib/photos/email";
import { accountAddress, promoteDepsFor, siteLinkFor } from "@/app/_lib/photos/wiring";
import { requestSite, type SiteOutcome } from "@/app/_lib/sites/generate";
import { failureCauseOf } from "@/app/_lib/sites/failure-cause";
import { ensureModelsProvider } from "@/app/_lib/sites/provider-bootstrap";
import { regenerateSite, type FirstGenerationStatus, type RegenerateDeps, type RegenerateOutcome } from "@/app/_lib/sites/regenerate";
import {
  defaultRoots,
  loadProspect,
  promoteServedSite,
  readServedSite,
  recordRegenerateDiscard,
  writeFactDraft,
  type StoreRoots,
} from "@/app/_lib/sites/store";
import { refusalBody } from "@/app/_lib/preview-gate";
import { transactionalEmailFromEnv } from "@/lib/providers/email/select";
import { ownerTimeZone } from "@/lib/geo/us-states";
import type { ResolvedOpsSession } from "./accounts-db";
import { isSameOrigin, verifyOpsCsrf } from "./csrf";
import { lifecycleLedger } from "./customer-write";
import { OPS_SESSION_COOKIE } from "./gate";
import { REBUILT_NOTICE_AUDIT, resendRebuiltNotice, type RebuiltResendDeps } from "./rebuilt-notice-resend";
import { originOf } from "./session-cookie";
import { recordOpsAudit, thrownKind, withAuditFlag } from "./write-audit";

/**
 * Generation console writes, the third write-control surface (ADR-0022 decision
 * 6c, INV-28 clause 5 amendment). Reached only from
 * `src/app/control/ops/generation/act/route.ts`, whose first statement is
 * `requireWriteOperator()`; this function receives the resolved, live,
 * write-capable operator (`gate`) and never re-derives capability. A read-only
 * `OPS_TOKEN` session is refused at the route before it reaches here, and
 * mutates nothing (the load-bearing gate, mutation-proven in `act/route.test.ts`).
 *
 * Three verbs, the first two replacing hand-run operator acts:
 *
 *   regenerate    ADR-0023: builds a candidate BESIDE the served site and swaps
 *                 it in only on a clean gate (`src/app/_lib/sites/regenerate.ts`),
 *                 so a regenerate can never take a live site down. Nothing served,
 *                 it is a first generation (clear any failure, then
 *                 `requestSite`). It costs a model call on the API channel
 *                 whether or not the candidate is swapped in, and it can replace
 *                 what the customer's visitors see, so it takes the TYPED-SLUG
 *                 confirm (condition 5): a mismatch writes nothing. A claimed
 *                 tenant's regenerate preflights the G1 notice before any model
 *                 call and is told of a swap (ADR-0023 decision 5).
 *
 *   clear_failed  The documented, audited replacement for the hand-run SQL that
 *                 cleared a generation stuck in `qa_failed` (docs/11, the known
 *                 runbook gap). A failure never replaces the served version, so
 *                 this touches no live site and a PLAIN confirm suffices (the
 *                 confirm copy says so). Files mode deletes `failure.json`;
 *                 postgres supersedes the failed row (`db.sites.supersedeFailed`).
 *
 *   resend_notice Compliance condition G2: re-sends a `site_rebuilt` notice that
 *                 failed after a swap, from the pinned composer and the stored
 *                 `created_at`, WITHOUT regenerating, only while that version is
 *                 still served (`./rebuilt-notice-resend.ts`). No model call and
 *                 no site change, so a PLAIN confirm; one `site.rebuilt_notice`
 *                 row per attempted send, like slice 6d's follow-up.
 *
 * One `ops_audit` row per completed write, naming the operator (condition 2): a
 * swap, a discard (a built candidate recorded with its spend), a first
 * generation, a cleared failure, and the one refusal that comes after a build
 * (`fixture_replay_unchanged`, its candidate recorded as an `unchanged` discard,
 * #114). Every other refusal, an `in_progress` answer and a no-op clear write
 * nothing, so they record nothing. Neither verb acts on customer
 * property under a consent grant: a regeneration rebuilds the tenant's OWN site
 * from its OWN confirmed facts, and a `qa_failed` clear touches nothing served,
 * so INV-1 requires no `consent_grant_id` and none is invented (condition 3).
 * CSRF (origin plus the per-session token) is checked on every write
 * (condition 5).
 *
 * EVERY RECORDED WRITE IS AUDITED (condition 2, ADR-0024). A first generation
 * clears a recorded failure BEFORE generate-on-request runs, and that can throw.
 * An admin that has changed state and then throws raises
 * `GenerationWriteIncompleteError`, never a bare error, and the handler audits
 * that recorded write with the thrown step and the error's class (never its
 * message) in `detail`. A bare throw means nothing changed and nothing is
 * audited. The served-site path records nothing until its last step (the
 * discard row, or the swap), and nothing after the swap throws: the G1 notice
 * reports its own outcome. The audit write never throws (`recordOpsAudit`); a
 * failure adds `audit=failed` to the redirect.
 */

export const GENERATION_WRITE_ACTIONS = ["regenerate", "clear_failed", "resend_notice"] as const;
export type GenerationWriteAction = (typeof GENERATION_WRITE_ACTIONS)[number];

const SLUG = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
const MAX_BODY_BYTES = 4096;

function isGenerationWriteAction(value: string): value is GenerationWriteAction {
  return (GENERATION_WRITE_ACTIONS as readonly string[]).includes(value);
}

/** The standard ops refusal: a 404, never a 405 or a 401, per ADR-0008. */
export function generationWriteRefusal(): NextResponse {
  return new NextResponse(refusalBody(), {
    status: 404,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store, private",
      "x-robots-tag": "noindex, nofollow",
    },
  });
}

function seeOther(req: NextRequest, path: string): NextResponse {
  const res = NextResponse.redirect(new URL(path, originOf(req)), 303);
  res.headers.set("cache-control", "no-store, private");
  res.headers.set("x-robots-tag", "noindex, nofollow");
  return res;
}

/** The urlencoded form body, byte-capped, or null. The URL is never read: only
 * the request body carries the CSRF token and the fields. */
async function readForm(req: NextRequest): Promise<URLSearchParams | null> {
  const type = (req.headers.get("content-type") ?? "").toLowerCase();
  if (!type.startsWith("application/x-www-form-urlencoded")) return null;
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return null;
  let text: string;
  try {
    text = await req.text();
  } catch {
    return null;
  }
  if (text.length > MAX_BODY_BYTES) return null;
  return new URLSearchParams(text);
}

// -------------------------------------------------------------------- the port

/**
 * The two generation admin operations the console needs, behind an interface so
 * the write handler tests against a fake and production resolves one per
 * `DATA_BACKEND`. Both reuse the existing generation path; neither reimplements
 * it.
 */
export interface GenerationAdmin {
  /** Clears a `qa_failed` generation so the tenant is eligible to generate
   * again. `cleared` is false when there was no failure to clear. Throws
   * `GenerationWriteIncompleteError` if it throws after clearing anything. */
  clearFailed(slug: string): Promise<{ cleared: boolean }>;
  /** ADR-0023's regenerate. Throws `GenerationWriteIncompleteError` if it
   * throws after changing anything. */
  regenerate(slug: string): Promise<RegenerateOutcome>;
}

export class GenerationAdminUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GenerationAdminUnavailableError";
  }
}

/** The step of an admin operation that threw after state had changed. */
export type GenerationWriteStep = "cleanup" | "generate";

/**
 * An admin operation changed state (a recorded failure cleared) and then a
 * later step threw. The GenerationAdmin contract: once anything has changed, a
 * throw is this error, so the handler can audit the recorded write (condition
 * 2, ADR-0024). It carries which step threw and the thrown step's error class
 * from `thrownKind`, never the original error or its message.
 */
export class GenerationWriteIncompleteError extends Error {
  override name = "GenerationWriteIncompleteError";
  constructor(
    readonly step: GenerationWriteStep,
    readonly errorKind: string,
  ) {
    super(`generation admin changed state, then its ${step} step threw (${errorKind})`);
  }
}

/**
 * How long a first generation (nothing served) holds the console request
 * before answering `pending`. The act route's `maxDuration` is 300 seconds
 * (ADR-0023, latency); this leaves headroom for the redirect and the audit
 * write, and covers ADR-0009's 180 second p95 budget.
 */
export const FIRST_GENERATION_WAIT_MS = 240_000;

type Env = Readonly<Record<string, string | undefined>>;

/** The regenerate's dependencies shared by both backends: the store facade, billing, the notice's sender and link. */
function sharedDeps(roots: StoreRoots | undefined, env: Env, backend: DataBackend): Omit<RegenerateDeps, "firstGeneration"> {
  return {
    prospect: (slug) => loadProspect(slug, roots),
    readServed: (slug) => readServedSite(slug, roots),
    promote: (slug, args) => promoteServedSite(slug, args, roots),
    recordDiscard: (slug, discard) => recordRegenerateDiscard(slug, discard, roots),
    // ADR-0041: a paid tenant's unconfirmed facts build an unpublished draft.
    writeDraft: (slug, draft) => writeFactDraft(slug, draft, roots),
    // ADR-0023 decision 5: claimed means the subscription state is not `none`.
    // The one check, shared with a first generation's photo source (GP2).
    claimed: tenantClaimed,
    recipient: accountAddress,
    siteLink: siteLinkFor,
    email: transactionalEmailFromEnv(env),
    replyTo: watchedReplyTo(env),
    channel: () => ensureModelsProvider().channel,
    stockPort: defaultStockPort(backend),
    // ADR-0023 decision 7: served owner photos are carried by the photo
    // promote's own reads and, for a requested takedown, its ledger and email.
    // Resolved only when the served version shows owner photos.
    ownerPhotos: () => promoteDepsFor(backend, env),
    ...(backend === "postgres"
      ? {
          stockMedia: async (slug: string) =>
            (await storeDb().stockMedia.listBySlug(slug)).map((m) => ({
              id: m.id,
              photographerName: m.photographerName,
              providerPageUrl: m.providerPageUrl,
              altText: m.altText,
            })),
        }
      : {}),
  };
}

/**
 * A first generation's outcome as the banner reads it. A recorded failure
 * without a QA report was a thrown error (a model or provider 400, for one),
 * so it settles as `errored`, never as a QA gate failure.
 */
export function firstGenerationStatusOf(outcome: SiteOutcome): FirstGenerationStatus {
  if (outcome.status === "failed") return failureCauseOf(outcome.failure) === "qa_gate" ? "failed" : "errored";
  return outcome.status;
}

/** Clear, then generate; a throw after a clear that landed is an incomplete write. */
async function clearThenGenerate(
  clear: () => Promise<boolean>,
  generate: () => Promise<FirstGenerationStatus>,
): Promise<{ clearedFailure: boolean; status: FirstGenerationStatus }> {
  const clearedFailure = await clear();
  try {
    return { clearedFailure, status: await generate() };
  } catch (err) {
    if (clearedFailure) throw new GenerationWriteIncompleteError("generate", thrownKind(err));
    throw err;
  }
}

/**
 * Files backend. `clear_failed` deletes `failure.json` (and any stale
 * `generating.json`), exactly as the docs/11 runbook says by hand. `regenerate`
 * with nothing served does the same and calls `requestSite`; with a served
 * site it builds a candidate and swaps through `promoteServedSite` (the lock
 * plus ref digest), and a discard writes `regenerate-discard.json`, never
 * `failure.json`.
 */
export function filesGenerationAdmin(roots: StoreRoots = defaultRoots(), env: Env = process.env): GenerationAdmin {
  const dirOf = (slug: string) => join(roots.sitesRoot, slug);
  const clear = async (slug: string): Promise<boolean> => {
    const dir = dirOf(slug);
    const failure = join(dir, "failure.json");
    if (!existsSync(failure)) return false;
    rmSync(failure, { force: true });
    // A crash can leave `generating.json` beside the failure; remove it too so
    // the slug is not reported as generating forever. The failure is already
    // cleared, so a throw here is an incomplete write, audited.
    try {
      rmSync(join(dir, "generating.json"), { force: true });
    } catch (err) {
      throw new GenerationWriteIncompleteError("cleanup", thrownKind(err));
    }
    return true;
  };
  return {
    async clearFailed(slug) {
      return { cleared: await clear(slug) };
    },
    async regenerate(slug) {
      return regenerateSite(slug, {
        ...sharedDeps(roots, env, "files"),
        firstGeneration: (s) =>
          clearThenGenerate(
            () => clear(s),
            async () => firstGenerationStatusOf(await requestSite(s, { roots, timeoutMs: FIRST_GENERATION_WAIT_MS })),
          ),
      });
    },
  };
}

/**
 * Postgres backend. `clear_failed` supersedes the tenant's `qa_failed` row(s)
 * (`db.sites.supersedeFailed`), so `getLatestFailure` returns null and the
 * tenant is eligible to generate again. `regenerate` with nothing served does
 * the same and calls `requestSite`; with a served site it builds a candidate
 * and swaps through 0013's `promote_site` (compare and set on the served row
 * id), and a discard is the marked `regenerate_discarded` row. Nothing here
 * supersedes a ready row: `promote_site` is the only thing that does (ADR-0023
 * decision 8; `supersedeReady` is retired).
 */
export function postgresGenerationAdmin(env: Env = process.env): GenerationAdmin {
  const clear = async (slug: string): Promise<boolean> => (await storeDb().sites.supersedeFailed(slug)).superseded;
  return {
    async clearFailed(slug) {
      return { cleared: await clear(slug) };
    },
    async regenerate(slug) {
      return regenerateSite(slug, {
        ...sharedDeps(undefined, env, "postgres"),
        firstGeneration: (s) =>
          clearThenGenerate(
            () => clear(s),
            async () => firstGenerationStatusOf(await requestSite(s, { timeoutMs: FIRST_GENERATION_WAIT_MS })),
          ),
      });
    },
  };
}

/** The admin for the current backend. Resolved per request, like the other
 * write surfaces bind their deps (ADR-0017: one `DATA_BACKEND` variable). */
export function defaultGenerationAdmin(backend: DataBackend = selectDataBackend()): GenerationAdmin {
  return backend === "files" ? filesGenerationAdmin() : postgresGenerationAdmin();
}

// ------------------------------------------------------------------ the handler

/** The re-send's dependencies for this process: the ops_audit ledger, the served ref, the G1 notice's sender and facts. */
export function defaultRebuiltResendDeps(env: Env = process.env): RebuiltResendDeps {
  return {
    ledger: () => lifecycleLedger(),
    servedRef: async (slug) => (await readServedSite(slug))?.ref ?? null,
    businessName: async (slug) => (await loadProspect(slug))?.facts.displayName ?? null,
    recipient: accountAddress,
    siteLink: siteLinkFor,
    email: transactionalEmailFromEnv(env),
    replyTo: watchedReplyTo(env),
    now: () => new Date(),
    timeZone: async (slug) => ownerTimeZone((await loadProspect(slug))?.facts.region),
  };
}

export async function applyGenerationWrite(
  req: NextRequest,
  gate: ResolvedOpsSession,
  resolveAdmin: () => GenerationAdmin = defaultGenerationAdmin,
  resendDeps: () => RebuiltResendDeps = defaultRebuiltResendDeps,
): Promise<Response> {
  // CSRF, both halves: origin first, then the per-session token over the cookie
  // value on this request. SameSite=Lax already blocks the cookie cross-site.
  if (!isSameOrigin(req)) return generationWriteRefusal();
  const cookieValue = req.cookies.get(OPS_SESSION_COOKIE)?.value ?? "";
  const body = await readForm(req);
  if (body === null) return generationWriteRefusal();
  if (!verifyOpsCsrf(cookieValue, body.get("csrf"))) return generationWriteRefusal();

  const action = body.get("action") ?? "";
  const slug = body.get("slug") ?? "";
  if (!isGenerationWriteAction(action) || !SLUG.test(slug)) return generationWriteRefusal();

  if (action === "resend_notice") {
    // G2: no model call and no change to any site, so a plain confirm.
    if (body.get("confirm") !== "1") {
      return seeOther(req, `/ops/generation/confirm?action=resend_notice&slug=${slug}`);
    }
    return resendNotice(req, slug, gate, resendDeps());
  }

  let admin: GenerationAdmin;
  try {
    admin = resolveAdmin();
  } catch {
    return seeOther(req, `/ops/prospects/${slug}?gen=not_wired`);
  }

  if (action === "regenerate") {
    // A takedown-grade change to the customer's own live site: the typed tenant
    // slug is the friction (condition 5). Without it, bounce to the confirm page.
    if (body.get("typedSlug") !== slug) {
      return seeOther(req, `/ops/generation/confirm?action=regenerate&slug=${slug}`);
    }
    return regenerate(req, slug, gate, admin);
  }

  // clear_failed: touches no served site, so a plain confirm suffices.
  if (body.get("confirm") !== "1") {
    return seeOther(req, `/ops/generation/confirm?action=clear_failed&slug=${slug}`);
  }
  return clearFailed(req, slug, gate, admin);
}

// -------------------------------------------------------------------- the verbs

/** A spend for the redirect: dollars to four places, as `sites.gen_cost_usd` stores it. */
const spent = (costUsd: number) => (Number.isFinite(costUsd) && costUsd >= 0 ? costUsd : 0).toFixed(4);

/** Where the operator lands, and the audit row's detail, for each regenerate outcome. */
function regenerateResult(slug: string, outcome: RegenerateOutcome): { path: string; detail: Record<string, unknown> | null } {
  const base = `/ops/prospects/${slug}`;
  switch (outcome.kind) {
    case "refused":
      // A refusal after a build recorded its candidate as a discard with its
      // spend: that is a recorded write, so it gets its row (#114).
      if (outcome.recorded) {
        return {
          path: `${base}?gen=refused_${outcome.reason}&spent=${spent(outcome.recorded.costUsd)}`,
          detail: {
            slug,
            outcome: "refused",
            reason: outcome.reason,
            recordedAs: "discarded_unchanged",
            costUsd: outcome.recorded.costUsd,
            ms: outcome.recorded.ms,
          },
        };
      }
      // Every other refusal is before the build: nothing written, nothing spent, no row.
      return { path: `${base}?gen=refused_${outcome.reason}`, detail: null };
    case "in_progress":
      return { path: `${base}?gen=in_progress`, detail: null };
    case "first_generation":
      return {
        path: `${base}?gen=first_${outcome.status}`,
        detail: { slug, outcome: "first_generation", clearedFailure: outcome.clearedFailure, generation: outcome.status },
      };
    case "promoted": {
      const notice = outcome.notice.status === "failed" ? `failed:${outcome.notice.error}` : outcome.notice.status;
      const takedown = outcome.ownerTakedown
        ? outcome.ownerTakedown.ledger === "failed"
          ? "unlogged"
          : outcome.ownerTakedown.notify.notified
            ? "sent"
            : "unsent"
        : null;
      const photos = `${outcome.ownerPhotosKept ? `&kept=${outcome.ownerPhotosKept.length}` : ""}${takedown ? `&takedown=${takedown}` : ""}`;
      return {
        path: `${base}?gen=promoted&spent=${spent(outcome.costUsd)}&notice=${outcome.notice.status}${photos}`,
        // `ref` and `rebuiltAt` let a failed notice be re-sent for exactly
        // this version while it is served (G2); both are identifiers.
        detail: {
          slug,
          outcome: "promoted",
          claimed: outcome.claimed,
          costUsd: outcome.costUsd,
          ms: outcome.ms,
          notice,
          ref: outcome.ref,
          rebuiltAt: outcome.createdAt,
          // Media ids only, never a path or a photo (INV-14 B2's rule for the back house).
          ...(outcome.ownerPhotosKept ? { ownerPhotosKept: outcome.ownerPhotosKept } : {}),
          ...(outcome.ownerTakedown
            ? {
                ownerTakedown: {
                  removed: outcome.ownerTakedown.removed,
                  ledger: outcome.ownerTakedown.ledger,
                  notified: outcome.ownerTakedown.notify.notified,
                  ...(outcome.ownerTakedown.notify.error ? { error: outcome.ownerTakedown.notify.error } : {}),
                },
              }
            : {}),
        },
      };
    }
    case "drafted":
      // ADR-0041: a draft written beside the served site; nothing served changed.
      return {
        path: `${base}?gen=drafted&spent=${spent(outcome.costUsd)}${outcome.ownerPhotosKept ? `&kept=${outcome.ownerPhotosKept.length}` : ""}`,
        detail: {
          slug,
          outcome: "drafted",
          costUsd: outcome.costUsd,
          ms: outcome.ms,
          draftRef: outcome.ref,
          basedOn: outcome.basedOn,
          ...(outcome.ownerPhotosKept ? { ownerPhotosKept: outcome.ownerPhotosKept } : {}),
        },
      };
    case "discarded":
      return {
        path: `${base}?gen=discarded_${outcome.reason}&spent=${spent(outcome.costUsd)}`,
        detail: { slug, outcome: "discarded", reason: outcome.reason, costUsd: outcome.costUsd, ms: outcome.ms, blockers: outcome.blockers },
      };
  }
}

async function regenerate(req: NextRequest, slug: string, gate: ResolvedOpsSession, admin: GenerationAdmin): Promise<Response> {
  const entry = { operatorId: gate.operator.id, action: "site.regenerate", target: slug } as const;
  let outcome: RegenerateOutcome;
  try {
    outcome = await admin.regenerate(slug);
  } catch (err) {
    if (err instanceof GenerationWriteIncompleteError) {
      // A recorded failure was cleared, so the regenerate is audited even
      // though a later step threw (condition 2, ADR-0024).
      const audited = await recordOpsAudit({
        ...entry,
        detail: { slug, outcome: "threw", clearedFailure: true, step: err.step, error: err.errorKind },
      });
      return seeOther(req, withAuditFlag(`/ops/prospects/${slug}?gen=failed`, audited));
    }
    if (err instanceof GenerationAdminUnavailableError) return seeOther(req, `/ops/prospects/${slug}?gen=not_wired`);
    // Nothing was recorded: the served site, if any, is untouched.
    return seeOther(req, `/ops/prospects/${slug}?gen=failed`);
  }
  const { path, detail } = regenerateResult(slug, outcome);
  if (detail === null) return seeOther(req, path);
  const audited = await recordOpsAudit({ ...entry, detail });
  return seeOther(req, withAuditFlag(path, audited));
}

async function clearFailed(req: NextRequest, slug: string, gate: ResolvedOpsSession, admin: GenerationAdmin): Promise<Response> {
  const entry = { operatorId: gate.operator.id, action: "generation.clear_failed", target: slug } as const;
  let cleared: boolean;
  try {
    ({ cleared } = await admin.clearFailed(slug));
  } catch (err) {
    if (err instanceof GenerationWriteIncompleteError) {
      // The failure is cleared, so the clear is audited though a later step threw.
      const audited = await recordOpsAudit({ ...entry, detail: { slug, outcome: "threw", step: err.step, error: err.errorKind } });
      return seeOther(req, withAuditFlag(`/ops/prospects/${slug}?gen=failed`, audited));
    }
    if (err instanceof GenerationAdminUnavailableError) return seeOther(req, `/ops/prospects/${slug}?gen=not_wired`);
    return seeOther(req, `/ops/prospects/${slug}?gen=failed`);
  }
  // A no-op (there was no failure to clear) records nothing, so the audit trail
  // carries only real state changes.
  if (cleared) {
    const audited = await recordOpsAudit({ ...entry, detail: { slug } });
    return seeOther(req, withAuditFlag(`/ops/prospects/${slug}?gen=cleared`, audited));
  }
  return seeOther(req, `/ops/prospects/${slug}?gen=nothing_to_clear`);
}

/**
 * G2. One `site.rebuilt_notice` row per attempted send (sent, or the failure by
 * class), naming the version's ref so the owed notice clears only for the
 * version it described. A refusal sends nothing and writes nothing.
 */
async function resendNotice(req: NextRequest, slug: string, gate: ResolvedOpsSession, deps: RebuiltResendDeps): Promise<Response> {
  const outcome = await resendRebuiltNotice(slug, deps);
  if (outcome.kind === "refused") return seeOther(req, `/ops/prospects/${slug}?gen=notice_refused_${outcome.reason}`);
  const notice = outcome.kind === "sent" ? "sent" : `failed:${outcome.error}`;
  const audited = await recordOpsAudit({
    operatorId: gate.operator.id,
    action: REBUILT_NOTICE_AUDIT.resend,
    target: slug,
    detail: { slug, ref: outcome.ref, rebuiltAt: outcome.rebuiltAt, notice, resend: true },
  });
  return seeOther(req, withAuditFlag(`/ops/prospects/${slug}?gen=notice_resent&notice=${outcome.kind === "sent" ? "sent" : "failed"}`, audited));
}
