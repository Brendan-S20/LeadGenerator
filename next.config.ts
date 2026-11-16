import type { NextConfig } from "next";

const config: NextConfig = {
  reactStrictMode: true,
  typedRoutes: true,
  // Issue #195: `unauthorized()` and `src/app/control/unauthorized.tsx`, the
  // operator console's sign-in screen for a signed-out page GET. Only
  // `requireOperator` calls it (pinned by the INV-28 scan).
  experimental: { authInterrupts: true },
  // INV-30 B3: the `/_fonts/[file]` route reads the vendored woff2 files from
  // src/lib/design/fonts at request time (`fontFileForPath`), so they are
  // traced into that function's bundle. The OFL.txt files ride along for the
  // export (B8). Keyed on both spellings of the route, the URL one and the
  // `%5F` folder one, so the include cannot miss on how Next names it.
  outputFileTracingIncludes: {
    "/_fonts/[file]": ["./src/lib/design/fonts/**/*.woff2", "./src/lib/design/fonts/**/OFL.txt"],
    "/%5Ffonts/[file]": ["./src/lib/design/fonts/**/*.woff2", "./src/lib/design/fonts/**/OFL.txt"],
  },
  // No `headers()` here. The operator console's noindex and no-store (ADR-0008
  // decision 4 parity, compliance F4, 2026-09-22) are set in `src/middleware.ts`
  // on the control host's `/ops` paths. A rule here matches the browser path
  // before the middleware rewrites it into `/control`, and on every host, so
  // the `/control/ops` rule that used to sit here matched nothing (security
  // review 2026-09-28, L2), and an `/ops` rule would also have hit tenant
  // hosts. Every ops route handler sets both headers itself as well.
};

export default config;
