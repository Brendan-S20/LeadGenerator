# Tessaloma Plumbing (sample fixture)

**A made-up business.** It exists only to show what the product builds, as one of the three demo samples in issue #43. Nothing here is a real business, a customer or a result. `facts.json` carries `sample: true` (SG1), and every claim, checkout, billing, publish, photo link, transactional and outbound path refuses it. docs/03 INV-10, ruling 2026-09-29 (sprint kk).

- Pack: `trades_emergency`. Planned theme: `dispatch`. Town: Tessaloma, a made-up town. Region: `AZ`, the real state code, so Arizona's state rules apply to it as they would to a real business there.
- Phone: (520) 555-0141 (NANPA fictional block). Email: office@example.com (RFC 2606). Website: none. Street: none. Postal code: none. Service area: Tessaloma only.
- No founding year, job count, licence, certification, award, membership, insurer, lender or person. `servedSampleFactProblems` fails a served sample with a founding year or a job count.
- Services, hours, price ranges, price drivers and a response promise are the made-up business's own facts. The QA gate checks the copy against them.
- Reviews: none. `proof.json` is an empty feed, so the gate can see it is empty (SG7). The page shows the sample reviews placeholder instead.
- Recorded 2026-10-17 through the handoff channel (ADR-0009): `npm run handoff:emit` and `npm run handoff:ingest`, three rounds, the schemas and the QA gate unchanged, gate PASS with no finding. Claims contract 2 (ADR-0026). One agent working session (Helm) wrote the facts and answered every prompt, not a person and not a fresh session per prompt. `handoff.json` says so in `authoredBy`. Treat the copy as a demo recording, not as representative model output for prompt tuning. Cost and latency: not measured.

## SG2 name check

SG2 names Michigan's LARA searches. This sample is in Arizona, so the record uses Arizona's own registers, as issue #43 lists them. Name checked: "Tessaloma Plumbing", and the town name "Tessaloma".

1. Web search, exact phrase: Done 2026-10-17 (issue #43). Exact-phrase searches for "Tessaloma" alone, with "Arizona" and with "plumbing" returned no US place and no business. The only hit was a Dutch dressage horse named Tessaloma, which is not a business.
2. Arizona Corporation Commission business entity search (exact and near spellings, trade names included): To run before the flag flips.
3. Arizona Registrar of Contractors licence search, business name, all licence classes: To run before the flag flips.
4. USGS GNIS, to confirm no real place is named Tessaloma: To run before the flag flips.
5. Web search for the name with "Arizona" and with "plumbing": Done 2026-10-17 as part of item 1.

Result: not cleared yet. Items 2 to 4 are owed by a person in a browser, with the date, the queries and the result written here, before `SAMPLES_GALLERY_APPROVED` flips. This session had no web access, so nothing above is a search result it ran.

## SG3 street check

Street: none. This record never carried one; the site names the town, Tessaloma, and no street.
A sample names its town and no street (queen's decision 2026-09-29, sprint kk, docs/03 INV-10 G2's alternative). `sampleFactViolations` refuses a sample with a street field or a street address in any fact, and the QA gate refuses one in any page's copy (rule `SG3 sample-street`).
