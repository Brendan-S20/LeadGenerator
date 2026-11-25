import { PRIVACY_PAGE_APPROVED, TERMS_PAGE_APPROVED } from "../_components/launch-flags";
import { SITE_CHROME_CSS, SiteFooter, SiteHeader } from "../_components/site-chrome";
import { submitStartAction } from "./actions";
import { START_CSS } from "./start-css";
import { StartForm } from "./start-form";
import { StartSent } from "./start-form-view";
import { START_MARKS_SCRIPT } from "./start-marks";

/** The /start page body, shared by the static page and its `?sent=1` variant (issue #274). */
export function StartBody({ sent }: { sent: boolean }) {
  return (
    <>
      <SiteHeader />
      <main className="st">
        <div className="np-container">
          {sent ? (
            <StartSent />
          ) : (
            <>
              <script dangerouslySetInnerHTML={{ __html: START_MARKS_SCRIPT }} />
              <StartForm action={submitStartAction} links={{ terms: TERMS_PAGE_APPROVED, privacy: PRIVACY_PAGE_APPROVED }} />
            </>
          )}
        </div>
      </main>
      <SiteFooter />
      <style>{SITE_CHROME_CSS}</style>
      <style>{START_CSS}</style>
    </>
  );
}
