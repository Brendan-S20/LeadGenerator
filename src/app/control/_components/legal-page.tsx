import { notFound } from "next/navigation";
import { LEGAL_CSS, LegalDocument, legalProblems, readLegal, resolveLegal, type LegalName } from "./legal";
import { contactInbox } from "./launch-flags";
import { MAIN_ID, SITE_CHROME_CSS, SiteFooter, SiteHeader } from "./site-chrome";

/**
 * The shell of `/privacy` and `/terms`: the shared header and footer around
 * the document. 404 unless the page's flag is on and its file is final (see
 * `./legal`). The flag is checked before the file is read, so while it is
 * off nothing is read at all. The inbox is read once, so the check and the
 * fill see the same state.
 */
export function LegalPage({ name, approved }: { name: LegalName; approved: boolean }) {
  if (!approved) notFound();
  const md = readLegal(name);
  const inbox = contactInbox();
  if (legalProblems(md, inbox).length > 0) notFound();
  return (
    <>
      {/* Issue #441: styles first, before the header, as on the home page; after the
          footer, a slow streamed load painted the header unstyled and then shifted <main>. */}
      <style>{SITE_CHROME_CSS}</style>
      <style>{LEGAL_CSS}</style>
      <SiteHeader skipTo={MAIN_ID} />
      <main id={MAIN_ID}>
        <LegalDocument md={resolveLegal(md, inbox)} />
      </main>
      <SiteFooter />
    </>
  );
}
