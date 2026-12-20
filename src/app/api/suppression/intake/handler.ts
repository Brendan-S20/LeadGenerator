import { timingSafeEqual } from "node:crypto";
import { appendSuppression, isSuppressed } from "@/app/_lib/suppression/store";
import { IntakeBatch, recordDeliveryFailures, type IntakeDeps, type IntakeResult } from "@/app/_lib/suppression/intake";
import { refusalBody } from "@/app/_lib/preview-gate";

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
 */

export const SUPPRESSION_INTAKE_ENABLED = false;
export const INTAKE_SECRET_ENV = "SUPPRESSION_INTAKE_SECRET";
export const INTAKE_MAX_BODY_BYTES = 64 * 1024;

const NO_STORE = { "cache-control": "no-store, private" } as const;

export interface IntakeRouteDeps extends IntakeDeps {
  readonly enabled: boolean;
  readonly env: Readonly<Record<string, string | undefined>>;
}

export function defaultIntakeRouteDeps(): IntakeRouteDeps {
  return {
    enabled: SUPPRESSION_INTAKE_ENABLED,
    env: process.env,
    append: (input) => appendSuppression(input),
    isSuppressed: (email) => isSuppressed(email),
    now: () => new Date(),
  };
}

export function intakeAuthorized(authorization: string | null, env: Readonly<Record<string, string | undefined>>): boolean {
  const secret = env[INTAKE_SECRET_ENV]?.trim() ?? "";
  if (secret.length < 32 || typeof authorization !== "string") return false;
  const expected = Buffer.from(`Bearer ${secret}`, "utf8");
  const given = Buffer.from(authorization, "utf8");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

const json = (body: IntakeResult | { error: string }, status: number) => Response.json(body, { status, headers: NO_STORE });

export async function handleSuppressionIntake(req: Pick<Request, "headers" | "text">, deps: IntakeRouteDeps): Promise<Response> {
  if (!deps.enabled || !intakeAuthorized(req.headers.get("authorization"), deps.env)) {
    return new Response(refusalBody(), {
      status: 404,
      headers: { "content-type": "text/html; charset=utf-8", ...NO_STORE, "x-robots-tag": "noindex, nofollow" },
    });
  }
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > INTAKE_MAX_BODY_BYTES) return json({ error: "too_large" }, 413);
  let text: string;
  try {
    text = await req.text();
  } catch {
    return json({ error: "bad_body" }, 400);
  }
  if (Buffer.byteLength(text, "utf8") > INTAKE_MAX_BODY_BYTES) return json({ error: "too_large" }, 413);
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
