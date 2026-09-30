# Varrowmere Electric (sample fixture)

**A made-up business.** It exists only to show what the product builds, on the public sample gallery. Nothing here is a real business, a customer or a result. `facts.json` carries `sample: true` (SG1), and every claim, checkout, billing, publish, photo link, transactional and outbound path refuses it. docs/03 INV-10, ruling 2026-09-29 (sprint kk).

- Pack: `trades_emergency`. Planned theme: `foundry`. Town: Roseville, MI.
- Phone: (586) 555-0133 (NANPA fictional block). Email: service@example.org (RFC 2606). Website: none.
- Licence line: none. Certifications, awards, memberships, manufacturer programs, insurers, lenders: none.
- Reviews: none. `proof.json` is an empty feed only where the pack places a reviews section, so the gate can see it is empty (SG7).
- Recorded through the handoff channel (ADR-0009), passing the schemas and the QA gate with no warning. The responses were authored by pipeline-engineer in its working session (sprint kk), not in a fresh session as the prompt asks, so treat the copy as a demo recording, not as representative model output for prompt tuning. Cost and latency: not measured.
- Re-recorded 2026-09-29 (sprint kk, INV-9 offer audit) through handoff:emit/ingest. The write prompt now carries the actions `ctaFor` resolves from the record and the OFFERS rule (INV-9, docs/07 "Offers and capability claims"), so every write call was reissued. The "Text Us" action and its sms: link are gone from every page, because the record carries no `acceptsTexts`. No fact was added to keep them. The replies are otherwise the earlier ones, and the gate passes them with no warning. Recorded again the same day through the same channel after compliance ruling kk7 added new patients or clients to the OFFERS rule: every write call reissued, each answered with the same reply, no page or plan changed. Recorded again 2026-09-30 after KK7-H added the heritage and tenure words to the OFFERS rule: same replies, no page or plan changed, and the site passes the heritage claims (every tenure year on it equals yearFounded). Recorded again 2026-09-30 (sprint kk11) after the compliance ruling added years of experience, and naming only an award the record names, to the OFFERS rule: every write call reissued, each answered with the same reply, no page or plan changed. No page on this site states years of experience or an award.

## SG2 name check

Date: 2026-09-29. Checked by pipeline-engineer (sprint kk). Name checked: "Varrowmere Electric".

1. LARA licensee search (MiPLUS, aca-prod.accela.com/LARA, business name, all licence types, which covers residential builder, M and A, electrical, plumbing and mechanical) and the professional licensee search (aca-prod.accela.com/MILARA, business name, all types, which covers accountancy firms). Positive controls run the same day returned rows ("Vandenberg" on MiPLUS: 3 rows; "Plante" on MILARA: 9 rows), so a zero below is a real zero.
   - "Varrowmere": 0 rows
   - "Varrow Mere": 0 rows
   - MILARA "Varrowmere", "Varrow Mere": 0 rows
2. LARA business entity search (MiBusiness Registry, mibusinessregistry.lara.state.mi.us): NOT RUN. The portal answered 403 to every automated request from this environment, including a plain page load. This item of SG2 is owed by a person in a browser, exact and near spellings, assumed names included, before the gallery serves this sample.
3. Web search: DuckDuckGo HTML results, exact-phrase queries, ads excluded. Positive control the same day: "Vandenberg Roofing" returned the Mission, BC and Menasha, WI businesses the compliance ruling names.
   - "Varrowmere Electric": 0 results
   - "Varrowmere" Michigan: 0 results
   - "Varrow Mere": 0 results
   - "Varrowmere": 9 results, all novels, a fantasy place name and a meditation video; no business
   - "Varrowmere" electrical: 1 result, an ebook listing
   - "Farrowmere" (one letter apart): a hop farm and brewery in Kent, England, a Wodehouse character and a wargaming terrain range; no Michigan business and nothing electrical

Brimwell was tried first and dropped: Brimwell Corporation is a Michigan entity (Saginaw), and Brimwell is a clothing brand.

## SG3 street check

Street: none. This record never carried one; the site names the town, Roseville, and no street.
SG3 asks that a sample's street not exist in its municipality, checked by a person against the city's or county's street or parcel records. The queen decided on 2026-09-29 (sprint kk) to remove street addresses from every sample instead, the alternative docs/03 INV-10 G2 names. A made-up street can be somebody's real one, and no pattern can check it. `sampleFactViolations` now refuses a sample with a street field or a street address in any fact, and the QA gate refuses one in any page's copy (rule `SG3 sample-street`).

Result: PASS on every check run here (no Michigan business with the same or a near name, no same-name business in the same trade, no brand, mark or person of note in the name). Open before the gallery serves: the LARA business entity search, by a person. No street record check is owed: the sample carries no street.
