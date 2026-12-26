import { tierById } from "@/lib/providers/billing";
import { DISCLOSURE_GBP } from "@/lib/render/html";
import { heroPriceLine } from "../_components/landing-copy";
import { PRIVACY_PAGE_APPROVED, TERMS_PAGE_APPROVED } from "../_components/launch-flags";
import { MAIN_ID, SITE_CHROME_CSS, SiteFooter, SiteHeader } from "../_components/site-chrome";
import { submitStartAction } from "./actions";
import { START_CSS } from "./start-css";
import { StartForm } from "./start-form";
import { StartSent } from "./start-form-view";
import { START_MARKS_SCRIPT } from "./start-marks";

/** The /start page body, shared by the static page and its `?sent=1` variant (issue #274). */
export function StartBody({ sent }: { sent: boolean }) {
  return (
    <>
      {/* Issue #441: styles first, before the header, as on the home page; after the
          footer, a slow streamed load painted the header unstyled and then shifted <main>. */}
      <style>{SITE_CHROME_CSS}</style>
      <style>{START_CSS}</style>
      <SiteHeader skipTo={MAIN_ID} />
      <main className="st" id={MAIN_ID}>
        <div className="np-container">
          {sent ? (
            <StartSent />
          ) : (
            <>
              <script dangerouslySetInnerHTML={{ __html: START_MARKS_SCRIPT }} />
              {/* The strings are passed in so the renderer and billing stay out of the browser bundle. */}
              <StartForm
                action={submitStartAction}
                links={{ terms: TERMS_PAGE_APPROVED, privacy: PRIVACY_PAGE_APPROVED }}
                priceLine={heroPriceLine(tierById("foundation").priceUsd)}
              />
              {/* docs/03 ll1: the disclosure renders wherever a price is stated. */}
              <p className="np-disclosure st-disclosure">{DISCLOSURE_GBP}</p>
            </>
          )}
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
