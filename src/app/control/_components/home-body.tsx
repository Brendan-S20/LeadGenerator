import { homeJsonLd, jsonLdString, plansJsonLd } from "@/app/_lib/page-meta";
import { Landing } from "./landing";
import { landingStateFromEnv } from "./landing-conditions";

/**
 * The home page's body, shared by `/` (static, `../page.tsx`) and the
 * `?sent=1` confirmation variant (`../%5Fv/home-sent/page.tsx`). The page
 * itself reads no request data, so `/` can be a static, edge-cached page
 * (issue #274). The middleware rewrites `/?sent=1` to the variant.
 */
export function HomeBody({ sent }: { sent: boolean }) {
  return (
    <>
      {[...homeJsonLd(), ...plansJsonLd()].map((block, i) => (
        <script key={i} type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdString(block) }} />
      ))}
      <Landing state={landingStateFromEnv({ sent })} />
    </>
  );
}
