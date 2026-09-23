# DISCOVER fixture sites

Static HTML served to `discover()` through an in-memory transport by `../testing.ts`. The test suite
makes no network request. Each directory is one website: `index.html` is `/`, `about.html` is
`/about`, `services/roof-repair.html` is `/services/roof-repair`, and `robots.txt` is `/robots.txt`.
A path with no file is a 404.

**Every site here is a fictional composite on a reserved `.test` host.** None is recorded from a
real business, deliberately: vendoring a real business's pages into a repository would copy their
expression, which is the exact act INV-23 exists to prevent, and a real prospect in a fixture
needs the written agreement on the pre-launch checklist. Phone numbers use the 555-01xx fictional
range. Licence numbers are made up.

| Site | What it proves |
|---|---|
| `lakeshore-roofing` | The ordinary case. JSON-LD LocalBusiness, microdata address, `tel:` and `mailto:` links, a services hub with children, and pages that must not be visited (gallery, blog, a PDF, an off-site link). Its JSON-LD also carries `description`, `slogan` and `award`, which the extractor never reads. |
| `kowalski-plumbing` | Facts only in footer text: an address split over two lines, a phone beside a fax, hours as days and times, a licence behind a label, an "Est." year, a labelled service area. No structured data at all. Its `robots.txt` is absent, so the 4xx rule (allow all) is exercised. |
| `hostile-roofing` | Superlatives everywhere, a `robots.txt` group naming Northlight that disallows `/services/` and sets a crawl delay, and an About page over the byte cap the test configures. |
| `great-lakes-electric` | Discovery breadth (sprint 2026-09-23-k). Links only in nav structures written the way small sites write them: a `div.site-menu` list with an unclosed `<li><a>`, a relative mixed-case `About-Us.html`, an absolute footer link to `/Contact_Us/` carrying a query and fragment, a body link to `/Hours.html`. The services hub and service area page are named only in a sitemap: `robots.txt` declares `sitemap_index.xml`, whose page sitemap (preferred over the post sitemap; an off-domain child and a `.gz` child are never requested) lists them. A hub child link reads "Licensed Generator Installs", which the F4 claim screen refuses. |

`kowalski-plumbing` also exercises the probe fallback: its home page links only a `.htm` contact page that 404s and it has no sitemap, so `/about` (served from `about.html`) is found by probing. Its About page carries a labelled services list and a claim sentence that yields nothing.

Files ending `.xml` are served as `application/xml`, `.txt` as `text/plain`, everything else as HTML.

Nothing here spells a Google Maps marker. The Maps-scan integration tests build their positive cases
inline, the same discipline `src/lib/pipeline/__fixtures__/README.md` states for the pipeline tree.
