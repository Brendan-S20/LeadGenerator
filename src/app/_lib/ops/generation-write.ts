import { copyFileSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { NextResponse, type NextRequest } from "next/server";
import { selectDataBackend, storeDb, type DataBackend } from "@/app/_lib/data-backend";
import { requestSite } from "@/app/_lib/sites/generate";
import { defaultRoots, type StoreRoots } from "@/app/_lib/sites/store";
import { refusalBody } from "@/app/_lib/preview-gate";
import type { ResolvedOpsSession } from "./accounts-db";
import { isSameOrigin, verifyOpsCsrf } from "./csrf";
import { OPS_SESSION_COOKIE } from "./gate";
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
 * Two verbs, replacing two hand-run operator acts:
 *
 *   regenerate    Supersedes the tenant's served version and runs a FRESH
 *                 generation through `requestSite` UNCHANGED (a model call on the
 *                 API channel; a fixture replay in dev). This is a takedown-grade
 *                 change to the customer's own live site, so it takes the
 *                 TYPED-SLUG confirm (condition 5), exactly as an owner-photo
 *                 withdraw does: a mismatch writes nothing. It is NOT the promote
 *                 (no re-dress from stored inputs), so a pre-inputs served site
 *                 (the old vandenberg shape) is regenerated into an
 *                 inputs-carrying site rather than refused; the promote's own
 *                 `no_inputs` refusal is untouched and still fires for a rebuild.
 *
 *   clear_failed  The documented, audited replacement for the hand-run SQL that
 *                 cleared a generation stuck in `qa_failed` (docs/11, the known
 *                 runbook gap). A failure never replaces the served version, so
 *                 this touches no live site and a PLAIN confirm suffices (the
 *                 confirm copy says so). Files mode deletes `failure.json`;
 *                 postgres supersedes the failed row (see the backend note on
 *                 `postgresGenerationAdmin`).
 *
 * One `ops_audit` row per completed write, naming the operator (condition 2).
 * Neither verb acts on customer property under a consent grant: a regeneration
 * rebuilds the tenant's OWN site from its OWN confirmed facts, and a
 * `qa_failed` clear touches nothing served, so INV-1 requires no
 * `consent_grant_id` and none is invented (condition 3). CSRF (origin plus the
 * per-session token) is checked on every write (condition 5).
 *
 * EVERY RECORDED WRITE IS AUDITED (condition 2, sprint 2026-09-27-ff). A
 * regenerate supersedes the served version (the customer's live site comes down)
 * BEFORE the fresh generation runs, and the generation can throw (a store fault,
 * say). An admin that has changed state and then throws raises
 * `GenerationWriteIncompleteError`, never a bare error, and the handler audits
 * that recorded write with the thrown step and the error's class (never its
 * message) in `detail`. A bare throw means nothing changed and nothing is
 * audited, as before. The audit write never throws (`recordOpsAudit`); a
 * failure adds `audit=failed` to the redirect.
 */

export const GENERATION_WRITE_ACTIONS = ["regenerate", "clear_failed"] as const;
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

/** What regenerate resolved to. `superseded` is whether a served version was
 * archived; `outcome` is the fresh generation's `requestSite` status. */
export interface RegenerateResult {
  readonly superseded: boolean;
  readonly outcome: "ready" | "pending" | "failed" | "not_found";
}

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
  /** Supersedes the served version and runs a fresh generation. Throws
   * `GenerationWriteIncompleteError` if it throws after changing anything. */
  regenerate(slug: string): Promise<RegenerateResult>;
}

export class GenerationAdminUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GenerationAdminUnavailableError";
  }
}

/** The step of an admin operation that threw after state had changed. */
export type GenerationWriteStep = "cleanup" | "clear_failed" | "generate";

/**
 * An admin operation changed state (a served version superseded, a recorded
 * failure cleared) and then a later step threw. The GenerationAdmin contract:
 * once anything has changed, a throw is this error, so the handler can audit
 * the recorded write (condition 2). It carries what changed and which step
 * threw, plus the thrown step's error class from `thrownKind`, never the
 * original error or its message.
 */
export class GenerationWriteIncompleteError extends Error {
  override name = "GenerationWriteIncompleteError";
  constructor(
    readonly superseded: boolean,
    readonly step: GenerationWriteStep,
    readonly errorKind: string,
  ) {
    super(`generation admin changed state, then its ${step} step threw (${errorKind})`);
  }
}

/**
 * Files backend. `clear_failed` deletes `failure.json` (and any stale
 * `generating.json`), exactly as the docs/11 runbook says by hand; `regenerate`
 * archives the served version into `superseded/` (keeping it for the record, as
 * the promote does) then removes the live files and any failure, and calls
 * `requestSite` so the next read regenerates. It reaches the files layout
 * directly rather than through a store write, because the store deliberately
 * offers no "clear" or "supersede for regeneration" verb (see the `SitesTable`
 * doc comment: "regeneration is an operator act this interface does not offer");
 * this is that operator act, now audited.
 */
export function filesGenerationAdmin(roots: StoreRoots = defaultRoots()): GenerationAdmin {
  const dirOf = (slug: string) => join(roots.sitesRoot, slug);
  return {
    async clearFailed(slug) {
      const dir = dirOf(slug);
      const failure = join(dir, "failure.json");
      if (!existsSync(failure)) return { cleared: false };
      rmSync(failure, { force: true });
      // A crash can leave `generating.json` beside the failure; remove it too so
      // the slug is not reported as generating forever. The failure is already
      // cleared, so a throw here is an incomplete write, audited.
      try {
        rmSync(join(dir, "generating.json"), { force: true });
      } catch (err) {
        throw new GenerationWriteIncompleteError(false, "cleanup", thrownKind(err));
      }
      return { cleared: true };
    },
    async regenerate(slug) {
      const dir = dirOf(slug);
      let superseded = false;
      if (existsSync(join(dir, "pages.json")) && existsSync(join(dir, "generation.json"))) {
        const stamp = new Date().toISOString().replace(/[:.]/g, "-");
        const archive = join(dir, "superseded", `${stamp}-regenerate`);
        mkdirSync(archive, { recursive: true });
        for (const name of ["inputs.json", "pages.json", "generation.json"]) {
          const from = join(dir, name);
          if (existsSync(from)) copyFileSync(from, join(archive, name));
        }
        superseded = true;
      }
      // Remove the live version and any recorded failure so `requestSite`
      // generates rather than serving or refusing. From the first removal on,
      // state has changed whenever there was anything to remove, so a throw is
      // an incomplete write (the served site is gone or the failure cleared).
      const changed = superseded || existsSync(join(dir, "failure.json")) || existsSync(join(dir, "generating.json"));
      let step: GenerationWriteStep = "cleanup";
      try {
        for (const name of ["inputs.json", "pages.json", "generation.json", "failure.json", "generating.json"]) {
          rmSync(join(dir, name), { force: true });
        }
        step = "generate";
        const result = await requestSite(slug, { roots });
        return { superseded, outcome: result.status };
      } catch (err) {
        if (changed) throw new GenerationWriteIncompleteError(superseded, step, thrownKind(err));
        throw err;
      }
    },
  };
}

/**
 * Postgres backend. The status move both verbs need (an existing `qa_failed` or
 * `ready` row to `superseded`) now has a primitive on `db.sites`
 * (`supersedeFailed` / `supersedeReady`, sprint 2026-09-26-aa), the audited
 * replacement for the hand-run runbook SQL. Reached directly through
 * `storeDb().sites`, the way the other ops writers reach the provider db; no
 * `sites` facade function is added, because these are one-line status moves the
 * store facade would only pass through, and the store's own regenerate path is
 * `requestSite`, which is already the facade for a fresh generation.
 *
 *   clear_failed  supersedes the tenant's `qa_failed` row(s) so
 *                 `getLatestFailure` returns null and the tenant is eligible to
 *                 generate again, the same end state files mode reaches by
 *                 deleting `failure.json`. A no-op reports `cleared: false`.
 *
 *   regenerate    supersedes the served (`ready`) row so a fresh
 *                 `requestSite` produces a new version at the next version
 *                 number (0008 never sees two ready rows: the old one leaves the
 *                 partial index before the new one turns ready). It also clears
 *                 any stuck `qa_failed` row first, so the generate is eligible
 *                 exactly as files-mode regenerate removes `failure.json` beside
 *                 the served files. `superseded` reports whether a served
 *                 version was archived, matching the files-mode `superseded`.
 *                 This is a fresh generation, NOT the promote: it never reads
 *                 stored inputs, so the promote's own `no_inputs` refusal is
 *                 untouched and the pre-inputs `no_inputs` promote guard stands.
 */
export function postgresGenerationAdmin(): GenerationAdmin {
  return {
    async clearFailed(slug) {
      const { superseded } = await storeDb().sites.supersedeFailed(slug);
      return { cleared: superseded };
    },
    async regenerate(slug) {
      // One status move, atomic: a throw here changed nothing and propagates.
      const { superseded } = await storeDb().sites.supersedeReady(slug);
      // From here a throw follows a recorded change whenever either supersede
      // moved a row, so it is raised as an incomplete write and audited.
      let clearedFailure = false;
      let step: GenerationWriteStep = "clear_failed";
      try {
        // Clear any recorded failure too, so the fresh generation is eligible,
        // as files-mode regenerate removes `failure.json`. Not reported: only
        // the served-version archive is the regenerate's `superseded`.
        ({ superseded: clearedFailure } = await storeDb().sites.supersedeFailed(slug));
        step = "generate";
        const result = await requestSite(slug);
        return { superseded, outcome: result.status };
      } catch (err) {
        if (superseded || clearedFailure) throw new GenerationWriteIncompleteError(superseded, step, thrownKind(err));
        throw err;
      }
    },
  };
}

/** The admin for the current backend. Resolved per request, like the other
 * write surfaces bind their deps (ADR-0017: one `DATA_BACKEND` variable). */
export function defaultGenerationAdmin(backend: DataBackend = selectDataBackend()): GenerationAdmin {
  return backend === "files" ? filesGenerationAdmin() : postgresGenerationAdmin();
}

// ------------------------------------------------------------------ the handler

export async function applyGenerationWrite(
  req: NextRequest,
  gate: ResolvedOpsSession,
  resolveAdmin: () => GenerationAdmin = defaultGenerationAdmin,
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

async function regenerate(req: NextRequest, slug: string, gate: ResolvedOpsSession, admin: GenerationAdmin): Promise<Response> {
  const entry = { operatorId: gate.operator.id, action: "site.regenerate", target: slug } as const;
  let result: RegenerateResult;
  try {
    result = await admin.regenerate(slug);
  } catch (err) {
    if (err instanceof GenerationWriteIncompleteError) {
      // The supersede (or the failure clear) is recorded, so the regenerate is
      // audited even though a later step threw (condition 2).
      const audited = await recordOpsAudit({
        ...entry,
        detail: { slug, superseded: err.superseded, outcome: "threw", step: err.step, error: err.errorKind },
      });
      return seeOther(req, withAuditFlag(`/ops/prospects/${slug}?gen=failed`, audited));
    }
    if (err instanceof GenerationAdminUnavailableError) return seeOther(req, `/ops/prospects/${slug}?gen=not_wired`);
    return seeOther(req, `/ops/prospects/${slug}?gen=failed`);
  }
  // The regenerate is the operator act, whatever the fresh generation then does
  // (ready, still generating, or its own qa_failed): the supersede-and-kick-off
  // happened and is recorded once.
  const audited = await recordOpsAudit({ ...entry, detail: { slug, superseded: result.superseded, outcome: result.outcome } });
  return seeOther(req, withAuditFlag(`/ops/prospects/${slug}?gen=regenerated`, audited));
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
