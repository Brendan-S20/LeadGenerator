# Birchcombe Cabinet Works (sample fixture)

**A made-up business.** It exists only to show what the product builds, on the public sample gallery. Nothing here is a real business, a customer or a result. `facts.json` carries `sample: true` (SG1), and every claim, checkout, billing, publish, photo link, transactional and outbound path refuses it. docs/03 INV-10, ruling 2026-09-29 (sprint kk).

- Pack: `showroom_retail`. Planned theme: `heritage`. Town: Ferndale, MI.
- Phone: (248) 555-0162 (NANPA fictional block). Email: showroom@example.net (RFC 2606). Website: none.
- Licence line: none. Certifications, awards, memberships, manufacturer programs, insurers, lenders: none.
- Reviews: none, and the pack places no reviews section on this site (SG7).
- Recorded through the handoff channel (ADR-0009), passing the schemas and the QA gate with no warning. The responses were authored by pipeline-engineer in its working session (sprint kk), not in a fresh session as the prompt asks, so treat the copy as a demo recording, not as representative model output for prompt tuning. Cost and latency: not measured.

## SG2 name check

Date: 2026-09-29. Checked by pipeline-engineer (sprint kk). Name checked: "Birchcombe Cabinet Works".

1. LARA licensee search (MiPLUS, aca-prod.accela.com/LARA, business name, all licence types, which covers residential builder, M and A, electrical, plumbing and mechanical) and the professional licensee search (aca-prod.accela.com/MILARA, business name, all types, which covers accountancy firms). Positive controls run the same day returned rows ("Vandenberg" on MiPLUS: 3 rows; "Plante" on MILARA: 9 rows), so a zero below is a real zero.
   - "Birchcombe": 0 rows
   - MILARA "Birchcombe": 0 rows
2. LARA business entity search (MiBusiness Registry, mibusinessregistry.lara.state.mi.us): NOT RUN. The portal answered 403 to every automated request from this environment, including a plain page load. This item of SG2 is owed by a person in a browser, exact and near spellings, assumed names included, before the gallery serves this sample.
3. Web search: DuckDuckGo HTML results, exact-phrase queries, ads excluded. Positive control the same day: "Vandenberg Roofing" returned the Mission, BC and Menasha, WI businesses the compliance ruling names.
   - "Birchcombe Cabinet": 0 results
   - "Birchcomb" cabinet: 0 results
   - "Birchcombe": 9 results. Two dormant-looking UK companies named Birchcombe Limited (Companies House), an Isle of Man entity, a surname, and one millwork portfolio page titled "The Birchcombe Library Paneling" (a project name, not a business). No Michigan business, and no business named Birchcombe in cabinets or millwork

## SG3 street check

Street: "412 Cobblemere Street", Ferndale. Web search for the street name with the town: "Cobblemere" Ferndale: 3 results, all a tabletop game adventure character; no street.
The SG3 check against Ferndale's own or the county's street or parcel records has NOT been done: it needs a person, and a Google Maps Platform lookup is not allowed (INV-21). Owed before the gallery serves this sample.

Brands: the two lines are the sample's own house lines, named with its own cleared name, so no third-party mark and no dealer relationship is implied. SampleBusinessFacts enforces that shape.

Result: PASS on every check run here (no Michigan business with the same or a near name, no same-name business in the same trade, no brand, mark or person of note in the name). Open before the gallery serves: the LARA business entity search and the street record check, by a person.
