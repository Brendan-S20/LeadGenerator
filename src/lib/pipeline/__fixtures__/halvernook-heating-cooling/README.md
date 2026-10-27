# Halvernook Heating and Cooling (sample fixture)

**A made-up business.** It exists only to show what the product builds, as one of the three demo samples in issue #43. Nothing here is a real business, a customer or a result. `facts.json` carries `sample: true` (SG1), and every claim, checkout, billing, publish, photo link, transactional and outbound path refuses it. docs/03 INV-10, ruling 2026-09-29 (sprint kk).

- Pack: `trades_emergency`. Planned theme: `foundry`. Town: Halvernook, a made-up town. Region: `VT`, the real state code, so Vermont's state rules apply to it as they would to a real business there.
- Phone: (802) 555-0183 (NANPA fictional block). Email: service@example.com (RFC 2606). Website: none. Street: none. Postal code: none. Service area: Halvernook only.
- No founding year, job count, licence, certification, award, membership, insurer, lender or person. `servedSampleFactProblems` fails a served sample with a founding year or a job count.
- Services, hours, price ranges, price drivers and a response promise are the made-up business's own facts. The QA gate checks the copy against them.
- Reviews: none. `proof.json` is an empty feed, so the gate can see it is empty (SG7). The page shows the sample reviews placeholder instead.
- Recorded 2026-10-17 through the handoff channel (ADR-0009): `npm run handoff:emit` and `npm run handoff:ingest`, three rounds, the schemas and the QA gate unchanged, gate PASS with no finding. Claims contract 2 (ADR-0026). One agent working session (Helm) wrote the facts and answered every prompt, not a person and not a fresh session per prompt. `handoff.json` says so in `authoredBy`. Treat the copy as a demo recording, not as representative model output for prompt tuning. Cost and latency: not measured.

## SG2 / G1 name and license check, 2026-10-24

Checked by Codex using live web search, following Brendan's task instruction that G1 is the demo business name and license collision check. Public-gallery approval: [PR #50, comment 6256409578](https://github.com/Brendan-S20/LeadGenerator/pull/50#issuecomment-6256409578), Oct 18, 2026, 7:18 PM ET.

- Business: **Halvernook Heating and Cooling**. Stated town: **Halvernook, Vermont** (the fixture's invented town). Trade: **heating and cooling**.
- Exact queries: `"Halvernook Heating and Cooling" Vermont`; `"Halvernook Heating and Cooling" "Halvernook" Vermont HVAC`. No results for either query; no matching real business found.
- Broader query: `Halvernook Vermont HVAC heating cooling business`. Returned unrelated businesses/directories, with no matching name or town. No collision found; no rename needed.
- License numbers: **none** in `facts.json`, recorded copy, or the rendered demo. No fictional license is needed because the line is omitted. Existing schema and QA checks remain in force.

Result: G1 checked under the current task's web-search and license criteria. This is a web-search finding, not a claim of exhaustive registry clearance. The earlier state entity, contractor-register and GNIS checks were not run; the current task specifies the web-search check instead of those earlier manual-browser steps. The historical 2026-10-17 search record is superseded by this dated check.

## SG3 street check

Street: none. This record never carried one; the site names the town, Halvernook, and no street.
A sample names its town and no street (queen's decision 2026-09-29, sprint kk, docs/03 INV-10 G2's alternative). `sampleFactViolations` refuses a sample with a street field or a street address in any fact, and the QA gate refuses one in any page's copy (rule `SG3 sample-street`).
