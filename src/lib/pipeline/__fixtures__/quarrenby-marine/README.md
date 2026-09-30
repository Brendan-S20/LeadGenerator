# Quarrenby Marine Service (sample fixture)

**A made-up business.** It exists only to show what the product builds, on the public sample gallery. Nothing here is a real business, a customer or a result. `facts.json` carries `sample: true` (SG1), and every claim, checkout, billing, publish, photo link, transactional and outbound path refuses it. docs/03 INV-10, ruling 2026-09-29 (sprint kk).

- Pack: `auto_marine`. Planned theme: `dispatch`. Town: Harrison Township, MI.
- Phone: (586) 555-0156 (NANPA fictional block). Email: shop@example.net (RFC 2606). Website: none.
- Licence line: none. Michigan licenses no boat or outboard mechanic, and the pack requires no licence line. Certifications, awards, memberships, manufacturer programs, insurers, lenders: none. No engine maker is named anywhere.
- Reviews: none, and the pack places no reviews section on this site (SG7).
- Replaces `kettlebrook-roofing` (docs/03 INV-10, status kk3): a `trades_replacement` sample needs a builder licence line, that line needs a street (INV-11), a sample carries no street, and no check is relaxed for a sample.
- Recorded through the handoff channel (ADR-0009), passing the schemas and the QA gate with no warning. The responses were authored by pipeline-engineer in its working session (sprint kk), not in a fresh session as the prompt asks, so treat the copy as a demo recording, not as representative model output for prompt tuning. Cost and latency: not measured.
- Re-recorded 2026-09-29 (sprint kk) through handoff:emit/ingest after the QA gate began grading reading level on every page, not the home page only: the contact service area section gained the body "These are the towns we serve.". No fact, claim or other page changed.
- Re-recorded 2026-09-29 (sprint kk, INV-9 offer audit) through handoff:emit/ingest. The write prompt now carries the actions `ctaFor` resolves from the record and the OFFERS rule (INV-9, docs/07 "Offers and capability claims"), so every write call was reissued. Each was answered with the earlier reply, which states no offer and passes the gate unchanged. No fact, plan or page changed. Recorded again the same day through the same channel after compliance ruling kk7 added new patients or clients to the OFFERS rule: every write call reissued, each answered with the same reply, no page or plan changed. Recorded again 2026-09-30 after KK7-H added the heritage and tenure words to the OFFERS rule: same replies, no page or plan changed, and the site passes the heritage claims (every tenure year on it equals yearFounded). Recorded again 2026-09-30 (sprint kk11) after the compliance ruling added years of experience, and naming only an award the record names, to the OFFERS rule: every write call reissued, each answered with the same reply, no page or plan changed. No page on this site states years of experience or an award.

## SG2 name check

Date: 2026-09-29. Checked by pipeline-engineer (sprint kk). Name checked: "Quarrenby Marine Service".

1. LARA licensee search (MiPLUS, aca-prod.accela.com/LARA, business name, all licence types, which covers residential builder, M and A, electrical, plumbing and mechanical) and the professional licensee search (aca-prod.accela.com/MILARA, business name, all types). Positive controls run the same day returned rows ("Vandenberg" on MiPLUS: 3 rows; "Plante" on MILARA: rows, Plante Moran entities), so a zero below is a real zero.
   - "Quarrenby": 0 rows
   - "Quarenby": 0 rows
   - "Quarren": 0 rows
   - MILARA "Quarrenby", "Quarenby", "Quarren": 0 rows
2. LARA business entity search (MiBusiness Registry, mibusinessregistry.lara.state.mi.us): NOT RUN. The portal answered 403 to every automated request from this environment earlier the same day. Owed by Brendan in a browser, exact and near spellings, assumed names included, before the gallery serves this sample.
3. Web search: NOT RUN, no usable answer from this environment on 2026-09-29 between 12:00 and 12:40 UTC. Every engine failed its positive control ("Vandenberg Roofing", which must return the Mission, BC business), so no zero could be trusted and none is recorded. DuckDuckGo HTML served its bot challenge or reset the connection on every request, and the lite endpoint reset. Bing answered, but its results ignored the quoted phrase, so the control failed. Brave returned 429, Yahoo 500, Mojeek and Ecosia 403. Owed before the gallery serves this sample, as exact-phrase queries with the control run the same day: "Quarrenby", "Quarrenby Marine", "Quarrenby" Michigan, "Quarrenby" marine, and the near spellings "Quarenby" and "Quarrenbey".

Pellmoor was considered first (LARA licensee searches: 0 rows) and set aside before any usable web search: "Pell" reads as the Pell Grant and its namesake.

## SG3 street check

Street: none. This record never carried one; the site names the town, Harrison Township, and no street.
SG3 asks that a sample's street not exist in its municipality, checked by a person against the city's or county's street or parcel records. The queen decided on 2026-09-29 (sprint kk) to remove street addresses from every sample instead, the alternative docs/03 INV-10 G2 names. A made-up street can be somebody's real one, and no pattern can check it. `sampleFactViolations` refuses a sample with a street field or a street address in any fact, and the QA gate refuses one in any page's copy (rule `SG3 sample-street`).

Result: PASS on the LARA licensee searches (no Michigan licensee with the same or a near name). No brand, mark or person of note is known in the name. Open before the gallery serves: the web searches above, and the LARA business entity search, by Brendan. No street record check is owed: the sample carries no street.
