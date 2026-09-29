# Thornquay Auto Repair (sample fixture)

**A made-up business.** It exists only to show what the product builds, on the public sample gallery. Nothing here is a real business, a customer or a result. `facts.json` carries `sample: true` (SG1), and every claim, checkout, billing, publish, photo link, transactional and outbound path refuses it. docs/03 INV-10, ruling 2026-09-29 (sprint kk).

- Pack: `auto_marine`. Planned theme: `ironwood`. Town: Dearborn, MI.
- Phone: (313) 555-0148 (NANPA fictional block). Email: frontdesk@example.com (RFC 2606). Website: none.
- Licence line: none. Certifications, awards, memberships, manufacturer programs, insurers, lenders: none.
- Reviews: none, and the pack places no reviews section on this site (SG7).
- Recorded through the handoff channel (ADR-0009), passing the schemas and the QA gate with no warning. The responses were authored by pipeline-engineer in its working session (sprint kk), not in a fresh session as the prompt asks, so treat the copy as a demo recording, not as representative model output for prompt tuning. Cost and latency: not measured.

## SG2 name check

Date: 2026-09-29. Checked by pipeline-engineer (sprint kk). Name checked: "Thornquay Auto Repair".

1. LARA licensee search (MiPLUS, aca-prod.accela.com/LARA, business name, all licence types, which covers residential builder, M and A, electrical, plumbing and mechanical) and the professional licensee search (aca-prod.accela.com/MILARA, business name, all types, which covers accountancy firms). Positive controls run the same day returned rows ("Vandenberg" on MiPLUS: 3 rows; "Plante" on MILARA: 9 rows), so a zero below is a real zero.
   - "Thornquay": 0 rows
   - "Thorn Quay": 0 rows
   - MILARA "Thornquay", "Thorn Quay": 0 rows
2. LARA business entity search (MiBusiness Registry, mibusinessregistry.lara.state.mi.us): NOT RUN. The portal answered 403 to every automated request from this environment, including a plain page load. This item of SG2 is owed by a person in a browser, exact and near spellings, assumed names included, before the gallery serves this sample.
3. Web search: DuckDuckGo HTML results, exact-phrase queries, ads excluded. Positive control the same day: "Vandenberg Roofing" returned the Mission, BC and Menasha, WI businesses the compliance ruling names.
   - "Thornquay": 0 results
   - "Thornquay" Michigan: 0 results
   - "Thornquay Auto Repair": 0 results
   - "Thorn Quay" auto: 9 results, all a listed warehouse and quay wall in Mistley, Essex, England; no business in any trade

Gearloft was tried first and dropped: GearLoft is a Gladiator (Whirlpool) garage storage trademark, and Gear Loft is a business in Fair Haven.

## SG3 street check

Street: "7720 Ashmantle Avenue", Dearborn. Web search for the street name with the town: "Ashmantle" Dearborn: 8 results, all game characters (World of Warcraft, Warhammer 40k) and a Twitch handle; no street.
The SG3 check against Dearborn's own or the county's street or parcel records has NOT been done: it needs a person, and a Google Maps Platform lookup is not allowed (INV-21). Owed before the gallery serves this sample.

Result: PASS on every check run here (no Michigan business with the same or a near name, no same-name business in the same trade, no brand, mark or person of note in the name). Open before the gallery serves: the LARA business entity search and the street record check, by a person.
