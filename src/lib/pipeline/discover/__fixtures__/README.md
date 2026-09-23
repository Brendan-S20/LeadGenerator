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

Nothing here spells a Google Maps marker. The Maps-scan integration tests build their positive cases
inline, the same discipline `src/lib/pipeline/__fixtures__/README.md` states for the pipeline tree.
