import { notFound } from "next/navigation";
import { LEGAL_CSS, LegalDocument, legalProblems, readLegal, type LegalName } from "./legal";
import { SITE_CHROME_CSS, SiteFooter, SiteHeader } from "./site-chrome";

/**
 * The shell of `/privacy` and `/terms`: the shared header and footer around
 * the document. 404 unless the page's flag is on and its file is final (see
 * `./legal`). The flag is checked before the file is read, so while it is
 * off nothing is read at all.
 */
export function LegalPage({ name, approved }: { name: LegalName; approved: boolean }) {
  if (!approved) notFound();
  const md = readLegal(name);
  if (legalProblems(md).length > 0) notFound();
  return (
    <>
      <SiteHeader />
      <main>
        <LegalDocument md={md} />
      </main>
      <SiteFooter />
      <style>{SITE_CHROME_CSS}</style>
      <style>{LEGAL_CSS}</style>
    </>
  );
}
