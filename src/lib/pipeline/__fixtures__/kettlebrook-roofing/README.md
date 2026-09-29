# Kettlebrook Roofing (sample fixture)

**A made-up business.** It exists only to show what the product builds, on the public sample gallery. Nothing here is a real business, a customer or a result. `facts.json` carries `sample: true` (SG1), and every claim, checkout, billing, publish, photo link, transactional and outbound path refuses it. docs/03 INV-10, ruling 2026-09-29 (sprint kk).

- Pack: `trades_replacement`. Planned theme: `ironwood`. Town: Clawson, MI.
- Phone: (248) 555-0114 (NANPA fictional block). Email: office@example.com (RFC 2606). Website: none.
- Licence line: Michigan Residential Builder SAMPLE-0114. Certifications, awards, memberships, manufacturer programs, insurers, lenders: none.
- Reviews: none. `proof.json` is an empty feed only where the pack places a reviews section, so the gate can see it is empty (SG7).
- Recorded through the handoff channel (ADR-0009), passing the schemas and the QA gate with no warning. The responses were authored by pipeline-engineer in its working session (sprint kk), not in a fresh session as the prompt asks, so treat the copy as a demo recording, not as representative model output for prompt tuning. Cost and latency: not measured.

## SG2 name check

Date: 2026-09-29. Checked by pipeline-engineer (sprint kk). Name checked: "Kettlebrook Roofing".

1. LARA licensee search (MiPLUS, aca-prod.accela.com/LARA, business name, all licence types, which covers residential builder, M and A, electrical, plumbing and mechanical) and the professional licensee search (aca-prod.accela.com/MILARA, business name, all types, which covers accountancy firms). Positive controls run the same day returned rows ("Vandenberg" on MiPLUS: 3 rows; "Plante" on MILARA: 9 rows), so a zero below is a real zero.
   - "Kettlebrook": 0 rows
   - "Kettle Brook": 0 rows
   - MILARA "Kettlebrook": 0 rows
2. LARA business entity search (MiBusiness Registry, mibusinessregistry.lara.state.mi.us): NOT RUN. The portal answered 403 to every automated request from this environment, including a plain page load. This item of SG2 is owed by a person in a browser, exact and near spellings, assumed names included, before the gallery serves this sample.
3. Web search: DuckDuckGo HTML results, exact-phrase queries, ads excluded. Positive control the same day: "Vandenberg Roofing" returned the Mission, BC and Menasha, WI businesses the compliance ruling names.
   - "Kettlebrook Roofing": 0 results
   - "Kettlebrook Roofing" Michigan: 0 results
   - "Kettle Brook Roofing": 0 results
   - "Kettlebrook" Michigan: 10 results, none a Michigan business (a ski condo development and trail in Vermont, a church in West Bend, WI, a UK place-name photo archive)
   - "Kettlebrook" roofing: 10 results, all UK directory pages for roofers serving the village of Kettlebrook, Staffordshire; none a business named Kettlebrook

## SG3 street check

Street: "1180 Tinderwick Lane", Clawson. Web search for the street name with the town: "Tinderwick" Clawson: 4 results, all fiction or social media (a Pathfinder wiki entry, a YouTube channel, TikTok tags); no street.
The SG3 check against Clawson's own or the county's street or parcel records has NOT been done: it needs a person, and a Google Maps Platform lookup is not allowed (INV-21). Owed before the gallery serves this sample.

Result: PASS on every check run here (no Michigan business with the same or a near name, no same-name business in the same trade, no brand, mark or person of note in the name). Open before the gallery serves: the LARA business entity search and the street record check, by a person.
