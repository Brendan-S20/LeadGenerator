import { Landing } from "./_components/landing";
import { landingStateFromEnv } from "./_components/landing-conditions";

/**
 * The control host root, `/`. `src/middleware.ts` rewrites `/` on
 * `CONTROL_DOMAIN` (and `localhost`) to `/control`, which is this file.
 *
 * Landing v2, `docs/copy-funnel-spec.md` section 12, built only from the text
 * pinned in docs/03 "Ruling 2026-09-29 (sprint kk3)". The view is
 * `./_components/landing.tsx`; this file reads the request and the gates once
 * (`landingStateFromEnv`) and hands them over, so every coupling in the ruling
 * is decided in one place. `page.test.ts` pins every rendered sentence.
 *
 * `?sent=1` renders the confirmation in place of the form; see
 * `src/app/api/interest/route.ts`, the narrow route that sets it.
 */
export default async function ControlHome({
  searchParams,
}: {
  searchParams: Promise<{ sent?: string }>;
}) {
  const { sent } = await searchParams;
  return <Landing state={landingStateFromEnv({ sent: sent === "1" })} />;
}
