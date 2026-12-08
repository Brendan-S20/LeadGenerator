import type { NextConfig } from "next";

/** Issue #274 item 2: `/marketing/**` images, 30 days plus a day of stale-while-revalidate. */
export const MARKETING_ASSET_CACHE_CONTROL = "public, max-age=2592000, stale-while-revalidate=86400";

/** The product domain, a `*.vercel.app` deployment, or localhost; never a tenant host. */
const CONTROL_HOST = "(?<host>customerready\\.app|localhost|.*\\.vercel\\.app)";

/** Issue #515: the deployed product hosts. Not localhost, where the confirm flow is still worked on. */
const DEPLOYED_CONTROL_HOST = "(?<host>customerready\\.app|.*\\.vercel\\.app)";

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
  // The operator console's noindex and no-store (ADR-0008 decision 4 parity,
  // compliance F4, 2026-09-22) are set in `src/middleware.ts` on the control
  // host's `/ops` paths, NOT here. A rule here matches the browser path before
  // the middleware rewrites it into `/control`, and on every host, so the
  // `/control/ops` rule that used to sit here matched nothing (security review
  // 2026-09-28, L2), and an `/ops` rule would also have hit tenant hosts. Every
  // ops route handler sets both headers itself as well.
  //
  // The one rule below is safe for exactly the reasons those were not: the
  // `/marketing/**` product images are real `public/` files the middleware
  // passes through unrewritten (`isControlPublicAsset`), and the rule is limited
  // to image extensions and to the control host (the product domain, a
  // `*.vercel.app` deployment, localhost), so a tenant host's refusal for the
  // same path never inherits a long cache (issue #274, item 2).
  //
  // 30 days, not `immutable` and not a year: these URLs are not fingerprinted
  // (the sample shots are regenerated in place), so a replaced image has to
  // reach a returning visitor within a bounded time. Fingerprinting them is the
  // way to `immutable`.
  // Issue #418: `/pricing` is a guessed or spoken URL with no page behind it;
  // the plans are the home page's `#pricing` section. Temporary (307) so a real
  // /pricing page can replace it later, and limited to the product host so a
  // tenant site's own `/pricing` is never redirected.
  async redirects() {
    return [
      {
        source: "/pricing",
        has: [{ type: "host", value: CONTROL_HOST }],
        destination: "/#pricing",
        permanent: false,
      },
      // Issue #515: the confirm flow has no real Places provider and no store
      // yet, so deployed it listed made-up businesses and dropped what was
      // submitted. `/start` is the intake that is read. Temporary (307) so the
      // flow can come back. `:path*` covers `/confirm` itself.
      {
        source: "/confirm/:path*",
        has: [{ type: "host", value: DEPLOYED_CONTROL_HOST }],
        destination: "/start",
        permanent: false,
      },
    ];
  },
  async headers() {
    return [
      {
        source: "/marketing/:path*\\.(webp|png|jpg|jpeg|avif|svg|gif)",
        has: [{ type: "host", value: CONTROL_HOST }],
        headers: [{ key: "Cache-Control", value: MARKETING_ASSET_CACHE_CONTROL }],
      },
    ];
  },
};

export default config;
