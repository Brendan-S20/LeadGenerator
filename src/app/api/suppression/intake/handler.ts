import { timingSafeEqual } from "node:crypto";
import { selectDataBackend, storeDb } from "@/app/_lib/data-backend";
import { postgresReviewMessageIds } from "@/app/_lib/review-requests/message-ids";
import { appendSuppression, isSuppressed } from "@/app/_lib/suppression/store";
import { IntakeBatch, recordDeliveryFailures, type IntakeDeps, type IntakeResult } from "@/app/_lib/suppression/intake";
import { readDeliveryReport, REPORT_MAX_BYTES, type DeliveryReportDeps } from "@/app/_lib/suppression/delivery-report";
import { thrownKind } from "@/app/_lib/ops/write-audit";
import { refusalBody } from "@/app/_lib/preview-gate";
import { pgHelpersOf } from "@/lib/providers/db/postgres";

/**
 * `POST /api/suppression/intake` (issue #65): bounce and complaint intake.
 * Contract and rules in `@/app/_lib/suppression/intake`.
 *
 * OFF. `SUPPRESSION_INTAKE_ENABLED` is false in code; while it is, and while
 * `SUPPRESSION_INTAKE_SECRET` is unset or the bearer does not match, every
 * request gets the same shared 404, before the body is read. The secret is its
 * own (never CRON_SECRET), server-only. No provider is chosen: a future adapter
 * posts `{ events: [{ kind, email, occurredAt?, provider? }] }`.
 *
 * Answers counts only, never an address. 200 when nothing failed to write, 500
 * with the counts when something did (so the sender retries; already-recorded
 * addresses are skipped on retry). A bad body is a 400, an oversized one a 413.
 *
 * RAW REPORTS. With `Content-Type: message/rfc822` the body is one mailed
 * bounce or complaint report, read by `readDeliveryReport`: only a report that
 * quotes a Message-ID we sent can suppress, and only that message's address.
 * A report with nothing to record is a 200 with zero counts and `ignored`, so a
 * forwarder does not resend it; a failed Message-ID lookup is a 500, so it
 * does. Where reports land and who forwards them here is not decided.
 */

export const SUPPRESSION_INTAKE_ENABLED = false;
export const INTAKE_SECRET_ENV = "SUPPRESSION_INTAKE_SECRET";
export const INTAKE_MAX_BODY_BYTES = 64 * 1024;

const NO_STORE = { "cache-control": "no-store, private" } as const;

export interface IntakeRouteDeps extends IntakeDeps {
  /** The address a Message-ID went to. Throws when it cannot be looked up. */
  readonly sentTo: DeliveryReportDeps["sentTo"];
  readonly enabled: boolean;
  /** Default `console.error`. */
  readonly log?: (line: string) => void;
  readonly env: Readonly<Record<string, string | undefined>>;
}

export function defaultIntakeRouteDeps(): IntakeRouteDeps {
  return {
    enabled: SUPPRESSION_INTAKE_ENABLED,
    env: process.env,
    append: (input) => appendSuppression(input),
    isSuppressed: (email) => isSuppressed(email),
    now: () => new Date(),
    sentTo: async (messageId) => {
      const h = selectDataBackend() === "postgres" ? pgHelpersOf(storeDb()) : null;
      if (!h) throw new Error("no store of sent Message-IDs");
      return postgresReviewMessageIds(h).recipientOf(messageId);
    },
  };
}

export function intakeAuthorized(authorization: string | null, env: Readonly<Record<string, string | undefined>>): boolean {
  const secret = env[INTAKE_SECRET_ENV]?.trim() ?? "";
  if (secret.length < 32 || typeof authorization !== "string") return false;
  const expected = Buffer.from(`Bearer ${secret}`, "utf8");
  const given = Buffer.from(authorization, "utf8");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

const json = (body: (IntakeResult & { ignored?: string }) | { error: string }, status: number) => Response.json(body, { status, headers: NO_STORE });

export async function handleSuppressionIntake(req: Pick<Request, "headers" | "text">, deps: IntakeRouteDeps): Promise<Response> {
  if (!deps.enabled || !intakeAuthorized(req.headers.get("authorization"), deps.env)) {
    return new Response(refusalBody(), {
      status: 404,
      headers: { "content-type": "text/html; charset=utf-8", ...NO_STORE, "x-robots-tag": "noindex, nofollow" },
    });
  }
  const raw = (req.headers.get("content-type") ?? "").trim().toLowerCase().startsWith("message/rfc822");
  const cap = raw ? REPORT_MAX_BYTES : INTAKE_MAX_BODY_BYTES;
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > cap) return json({ error: "too_large" }, 413);
  let text: string;
  try {
    text = await req.text();
  } catch {
    return json({ error: "bad_body" }, 400);
  }
  if (Buffer.byteLength(text, "utf8") > cap) return json({ error: "too_large" }, 413);
  if (raw) return handleReport(text, deps);
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return json({ error: "bad_body" }, 400);
  }
  const batch = IntakeBatch.safeParse(body);
  if (!batch.success) return json({ error: "bad_body" }, 400);
  const result = await recordDeliveryFailures(batch.data.events, deps);
  return json(result, result.failed > 0 ? 500 : 200);
}

async function handleReport(text: string, deps: IntakeRouteDeps): Promise<Response> {
  let report: Awaited<ReturnType<typeof readDeliveryReport>>;
  try {
    report = await readDeliveryReport(text, { sentTo: deps.sentTo, now: deps.now });
  } catch (error) {
    // The error's class only: a message could quote the address or the Message-ID.
    (deps.log ?? console.error)(`[suppression] delivery report lookup failed: ${thrownKind(error)}`);
    return json({ error: "unavailable" }, 500);
  }
  if (report.kind === "ignored") return json({ recorded: 0, already: 0, rejected: 0, failed: 0, ignored: report.why }, 200);
  const result = await recordDeliveryFailures(report.events, deps);
  return json(result, result.failed > 0 ? 500 : 200);
}
