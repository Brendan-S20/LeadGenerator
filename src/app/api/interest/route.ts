import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { takeSlots, type ThrottleRule } from "@/app/_lib/accounts/throttle";
import {
  INTEREST_FIELD_MAX,
  INTEREST_MAX_BODY_BYTES,
  INTEREST_PER_CLIENT_PER_HOUR,
  INTEREST_PER_EMAIL_PER_HOUR,
} from "./limits";
import { START_FORM_LIVE } from "@/app/_lib/intake/flag";
import { STATE_ERROR } from "@/app/_lib/intake/schema";
import { US_STATE_CODES } from "@/lib/geo/us-states";
import { canStoreInterestEmail } from "./privacy-gate";
import { writeInterestRecord } from "./store";

/**
 * The front-house interest capture, `docs/copy-funnel-spec.md` section 8.7.
 * Granted to the designer by the queen this sprint, narrow on purpose:
 *
 *   - Validates with zod. `businessName`, `email` and `state` (a two letter
 *     code, ADR-0033) are required, `city` is optional. No other field is
 *     accepted.
 *   - Appends one JSON file per submission to `data/interest/` (see
 *     `./store.ts`), the same generate-on-request-store pattern as
 *     `data/prospects/` and `data/outbox/`: gitignored, a tracked README
 *     describes the shape.
 *   - 303s back to `/?sent=1` once the shape is valid, so the landing page
 *     renders its confirmation state.
 *   - No email send (DISCOVER, self-serve generation, and the interest ->
 *     prospect pipeline are all out of scope here; this route's whole job is
 *     recording that someone asked). No other side effect. Logs nothing but
 *     a timestamp and the email's domain, never the local part, a business
 *     name, or a city, so a server log is never a second, unreviewed place
 *     personal data ends up.
 *
 * A malformed submission 400s with a plain message; there is no error state
 * on the landing page to route back to; a JavaScript-free form has no way to
 * show one inline without a page reload anyway, and the fields here are
 * exactly the ones a required-attribute browser validation already keeps a
 * normal submission from reaching empty.
 *
 * Abuse limits (security review 2026-09-28, L1), checked in this order:
 *   - 415 for anything but `application/x-www-form-urlencoded`, which is
 *     what the landing page's plain form posts.
 *   - 413 for a body over `INTEREST_MAX_BODY_BYTES`, counted while reading,
 *     so a missing or false Content-Length does not get a larger body in.
 *   - 400 for a field over its cap (`INTEREST_FIELD_MAX`), same as any other
 *     malformed submission.
 *   - 429 past `INTEREST_PER_CLIENT_PER_HOUR` from one client address or
 *     `INTEREST_PER_EMAIL_PER_HOUR` for one email, on the shared
 *     insert-if-absent throttle (`accounts/throttle.ts`).
 *
 * The numbers live in `./limits.ts`: a route file may export only handlers.
 */

const InterestSubmission = z.object({
  businessName: z.string().trim().min(1, "businessName is required").max(INTEREST_FIELD_MAX.businessName),
  email: z
    .string()
    .trim()
    .min(1, "email is required")
    .max(INTEREST_FIELD_MAX.email)
    .email("email must look like an email address"),
  city: z
    .string()
    .trim()
    .max(INTEREST_FIELD_MAX.city)
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined)),
  state: z.enum(US_STATE_CODES, { errorMap: () => ({ message: STATE_ERROR }) }),
});

function emailDomain(email: string): string {
  return email.split("@")[1] ?? "unknown";
}

/** The body as text, or null once it passes `max` bytes. Reads no further than that. */
async function readCapped(req: NextRequest, max: number): Promise<string | null> {
  const declared = Number(req.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > max) return null;
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

/** The first address in `x-forwarded-for` (the platform's own), else `x-real-ip`, else one shared bucket. */
function clientKey(req: NextRequest): string {
  const forwarded = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const real = req.headers.get("x-real-ip")?.trim();
  const address = (forwarded || real || "unknown").slice(0, 64);
  return address;
}

function throttleRules(client: string, email: string): readonly ThrottleRule[] {
  return [
    { key: `interest:client:${client}`, limit: INTEREST_PER_CLIENT_PER_HOUR, windowSeconds: 3600 },
    { key: `interest:email:${email.toLowerCase()}`, limit: INTEREST_PER_EMAIL_PER_HOUR, windowSeconds: 3600 },
  ];
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  // Issue #39: with /start live the waitlist is retired. Nothing is read or
  // stored; rows already stored stay until the 180 day purge covers them.
  if (START_FORM_LIVE) return NextResponse.json({ ok: false, error: "retired", use: "/start" }, { status: 410 });
  if (!canStoreInterestEmail()) return NextResponse.json({ ok: false, error: "privacy_page_not_live" }, { status: 404 });

  const contentType = (req.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase();
  if (contentType !== "application/x-www-form-urlencoded") {
    return NextResponse.json({ ok: false, error: "unsupported_media_type" }, { status: 415 });
  }
  const body = await readCapped(req, INTEREST_MAX_BODY_BYTES);
  if (body === null) return NextResponse.json({ ok: false, error: "too_large" }, { status: 413 });
  const form = new URLSearchParams(body);
  const parsed = InterestSubmission.safeParse({
    businessName: form.get("businessName") ?? undefined,
    email: form.get("email") ?? undefined,
    city: form.get("city") ?? undefined,
    state: form.get("state") ?? undefined,
  });

  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: "invalid_submission", detail: parsed.error.issues }, { status: 400 });
  }

  const throttle = await takeSlots(throttleRules(clientKey(req), parsed.data.email));
  if (!throttle.ok) return NextResponse.json({ ok: false, error: "rate_limited" }, { status: 429 });

  const at = new Date();
  await writeInterestRecord({ ...parsed.data, submittedAt: at.toISOString() });

  // Timestamp and email domain only, per the module comment above.
  console.log(`[interest] ${at.toISOString()} ${emailDomain(parsed.data.email)}`);

  // The fragment lands the visitor back at the form section, where the
  // confirmation register renders in place of the form.
  const redirectUrl = new URL("/?sent=1#get-started", req.url);
  return NextResponse.redirect(redirectUrl, 303);
}
