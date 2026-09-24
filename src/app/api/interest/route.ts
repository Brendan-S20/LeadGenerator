import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { writeInterestRecord } from "./store";

/**
 * The front-house interest capture, `docs/copy-funnel-spec.md` section 8.7.
 * Granted to the designer by the queen this sprint, narrow on purpose:
 *
 *   - Validates with zod. `businessName` and `email` are required, `city` is
 *     optional. No other field is accepted.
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
 */

const InterestSubmission = z.object({
  businessName: z.string().trim().min(1, "businessName is required"),
  email: z
    .string()
    .trim()
    .min(1, "email is required")
    .email("email must look like an email address"),
  city: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined)),
});

function emailDomain(email: string): string {
  return email.split("@")[1] ?? "unknown";
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const form = await req.formData();
  const parsed = InterestSubmission.safeParse({
    businessName: form.get("businessName") ?? undefined,
    email: form.get("email") ?? undefined,
    city: form.get("city") ?? undefined,
  });

  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: "invalid_submission", detail: parsed.error.issues }, { status: 400 });
  }

  const at = new Date();
  await writeInterestRecord({ ...parsed.data, submittedAt: at.toISOString() });

  // Timestamp and email domain only, per the module comment above.
  console.log(`[interest] ${at.toISOString()} ${emailDomain(parsed.data.email)}`);

  // The fragment lands the visitor back at the form section, where the
  // confirmation register renders in place of the form.
  const redirectUrl = new URL("/?sent=1#get-started", req.url);
  return NextResponse.redirect(redirectUrl, 303);
}
