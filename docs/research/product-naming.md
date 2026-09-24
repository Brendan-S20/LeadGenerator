# Product naming: a memo to decide by reacting

**Research date 2026-09-24, written for the queen's naming task. This is a first-pass screen,
not a trademark clearance. Nothing here is legal advice, and nothing here replaces the knockout
search in section 5.**

Brendan confirmed "Northlight" as the working name on 2026-09-20 and gated the final call on two
moments: registering the product domain and the first outbound send (`.claude/hive/STATE.md`, open
question 1). Both are close. This memo exists so the call can be made by reacting to a short list.

## Evidence labels

- **[verified]** I observed it directly today: a registry RDAP or whois record, or a vendor's own
  page that I opened and read.
- **[reported]** A search-engine summary, a directory listing, or a trademark aggregator
  (Trademarkia) that I did not confirm at the source. Directionally useful. Not proof.
- **[inferred]** My reasoning over the above. Argument, not fact.
- **[guess]** No evidence either way. Named so nobody mistakes it for a finding.

Screen mechanics, and one deviation from the brief. `rdap.org` returned HTTP 403 to every request
from this environment, so .com lookups used Verisign's authoritative registry RDAP
(`rdap.verisign.com/com/v1/domain/<name>.com`) with the same meaning: 404 is unregistered, 200 is
taken. The .io lookup used the Identity Digital registry RDAP; .site fell back to whois. Collision
searches ran "<name> marketing", "<name> websites" and "<name> software" or close variants. The
trademark first pass read the first page of Trademarkia results only.

---

## 0. The short version

1. **Northlight fails the same screen every other candidate faced.** At least seven businesses use
   Northlight or North Light for web design or marketing, and one of them sells a managed website
   bundle to local trades, roofers included. `northlight.site`, the preview host the PRD and the
   code assume, was registered on 2025-09-04 by someone. If that someone is not Brendan, the
   preview domain has to change whatever name he picks. Details in section 2.
2. **40 names were screened besides Northlight. 4 survived.** I did not pad the list. Survivors: **Truckdoor,
   Doorplate, Yardlight, North Local.** Section 3.
3. **Recommendation: Truckdoor first, Doorplate second.** Section 4.
4. **Architecture: a standalone product name, endorsed by The North** ("Truckdoor, a product of
   The North"). This is the pattern already in the footer and the ad disclosure. Do not lean the
   product name on "North": a 350,000-merchant payments company called North is headquartered in
   Troy, Michigan, and sells to the same small businesses. Section 1.7.
5. **Before lock-in, either way:** a real knockout search, buy the .com and the preview domain the
   same day, find out who owns `northlight.site`, and schedule the rename sprint for two
   compliance guards that hard-code "Northlight". Section 5.

---

## 1. What the name must do

Each criterion carries the source that makes it a requirement, not a taste.

### 1.1 The radio test: heard once on a phone, spelled right

The owner reads email on a phone between jobs (`docs/01-prd.md` section 4), and the word of mouth
that matters happens at the supply house (`docs/research/competitive-landscape.md` section 1.2).
The name has to survive "this is Brendan from ___" on a bad cell connection, then get typed into a
search bar by somebody who only heard it. Pass means one obvious spelling. Partial means the only
ambiguity is one word versus two. Fail means a real fork in spelling.

### 1.2 Fits the ownership positioning

Ownership ranks first in the evidence-ranked wedge. It is the only claim that answers a pain
written into a competitor's own contract: Hibu's terms say the domain it provides "will be
registered to us" (`docs/research/buyer-side-competition.md` sections 2.1 and 4.1;
`docs/copy-funnel-spec.md`, "What changed in the 2026-09-22 re-cut"). A name that points at the
owner's own property beats a name that points at us.

### 1.3 Does not sound like the agencies this buyer distrusts

This buyer has been pitched by Hibu, Thryv, LocaliQ and Scorpion (`docs/01-prd.md` section 1;
`docs/research/buyer-side-competition.md` section 1.2). The screen below turned up the naming
habits to avoid, with evidence: the "One" prefix (Hibu sells a product called Hibu One, and OneLocal
sells local marketing), "Signpost" rhymes (Hibu bought Signpost's marketing software business, announced 2023-09-11,
per `competitive-landscape.md` section 1.1), and the Digital, Media, Marketing, IQ suffixes that every
losing candidate below carries. [reported for Hibu One and OneLocal, via search summary]

### 1.4 Works on an invoice

Google requires a third-party manager to itemize the fee on invoices
(`buyer-side-competition.md` section 2.5). Our disclosure constant opens with the product name:
"Northlight fee: ${price}/mo, {tier} plan. Month to month. Cancel anytime."
(`docs/copy-funnel-spec.md` section 0). Whatever the name is, it will sit in front of the word
"fee" on every receipt. It has to read like a company the owner is paying, not a campaign.

### 1.5 The .com is plausibly obtainable

The product domain is on the critical path (`.claude/hive/STATE.md`; `docs/00-business-case.md`
section 7). Plausible means one of: the exact .com is unregistered, or it is parked on a sale
marketplace (HugeDomains, GoDaddy NameFind, Atom, Afternic, Spaceship), or a clean `get<name>.com`
is unregistered. Every real-word .com screened today was registered. That is normal and not
disqualifying; an exact .com in active use by another business is.

### 1.6 No obvious trademark collision in marketing or website services

The relevant federal classes are 35 (advertising, marketing, business services) and 42 (website
design, hosting, software as a service), with class 9 for downloadable software. STATE open
question 1 requires a knockout search before either lock-in moment. This memo screens for the
obvious collisions only: a live mark, or an operating business, using the same name for
overlapping services.

### 1.7 Name architecture, with a recommendation

Four options: a standalone brand with no visible parent; a standalone brand endorsed by The North;
a family name built on "North"; or selling under "The North" itself.

**Recommendation: standalone, endorsed.** The product name stands alone on the invoice, the
preview, and the from line. "A product of The North" rides in the footer and the advertisement
disclosure, exactly where it sits today (`copy-funnel-spec.md` sections 3, 5 and 8.8;
`src/lib/providers/outbound/templates.ts`, `AD_DISCLOSURE`). Reasons, in order of weight:

1. **"North" is occupied in Metro Detroit by a vendor that sells to this exact buyer.** North,
   formerly North American Bancard, is a payments company headquartered in Troy, Michigan, serving
   over 350,000 merchants through more than 3,000 sales partners. [reported, Wikipedia,
   https://en.wikipedia.org/wiki/North_(payment_processing_company)] A name built on "North" asks a
   Troy roofer to tell us apart from his card processor's reps, the sales motion we tell him he is
   escaping. [inferred] The screen also found The North Alliance, a 1,250-person agency network
   with a Chicago office, and at least five "Due North" marketing shops, one of them in Northport,
   Michigan. [reported]
2. **A real company behind the product answers a documented objection.** The buyer has learned to
   distrust cheap local web shops that cannot show who built them (`buyer-side-competition.md`
   section 1.2(d)). The endorsement line supplies that. It does not need to be in the product
   name to do it. [inferred]
3. **CAN-SPAM identity is already built for it.** The outbound composer refuses a from name that
   does not name The North or Northlight (`src/lib/providers/outbound/compose.ts`, `NAMES_US`,
   INV-25). A from line like "Brendan at Truckdoor, a product of The North" passes the existing
   check through "The North". [verified by reading the code]
4. **Cold email is a reputation risk, and it should land on the product, not the parent.** The
   plan is previews for two thousand businesses (`00-business-case.md` section 4.2). Some of those
   owners will be annoyed. An endorsed standalone name keeps that off The North's other work.
   [inferred]

What I do not know: what The North means to anyone in Metro Detroit today. If The North already
has a local reputation with trades owners, the endorsement line is worth more than I have assumed.
[guess]

---

## 2. The Northlight baseline, screened honestly

### 2.1 Who uses the name in our services

| User | What they sell | Label |
|---|---|---|
| Northlight Studio, near Arkadelphia, Arkansas (buildwithnorthlight.com) | "a done-for-you system, managed": website plus lead capture, booking and follow-up for local service businesses; portfolio includes roofing contractors; $1,500 build then $97/mo, $2,500 then $197/mo, $3,500 then $397/mo | [verified, page read 2026-09-24] |
| Northlight Marketing & Promotion, Chester County, Pennsylvania (northlightadv.com) | advertising and design agency, 25 years, "We build web sites that work" | [reported] |
| NorthLight Digital Solutions LLC, Saint Paul, Minnesota | website development, hosting, SEO | [reported] |
| Northlight Web Studio (northlightwebstudio.com) | boutique web design for service businesses | [reported] |
| Northlight Web Site Design Group, Waldoboro, Maine | web design (Yelp listing) | [reported] |
| North Light Creative (northlightcreative.com); North Light Marketing (northlightmarketing.com) | website design; marketing | [reported] |
| Northlight, a macOS AI sales agent | automates LinkedIn and email outreach for small businesses and agencies | [verified, Software Advice listing read 2026-09-24] |
| Northlight Solutions Group (New Hampshire); Northlight LLC (Wyoming) | Salesforce consulting; software development and hosting | [reported] |

The first row is the problem. It is our offer, sold to our buyer, under our name, 800 miles away.
The seventh row is a quieter problem: an owner who gets a cold email and searches the sender's
name can land on a tool that automates cold outreach. For a pitch built on trust, that is the
wrong first search result. [inferred]

### 2.2 Trademark first pass

Trademarkia, first results page [reported]:

| Mark | Owner | Status | Classes |
|---|---|---|---|
| NORTHLIGHT | Northlight Theatre | live, registered, serial 73585590 | 41, production of plays |
| NORTHLIGHT | Remedy Entertainment Oyj | live, registered, serial 85803894, reg. 5156339 | 9 and 42, game engine software |
| NORTHLIGHT | Gordon Companies, Inc. | live, registered, serial 98167331 | 11, 20, 24, 26, 27, decor and lighting goods |
| NORTHLIGHT, NORTH LIGHT | Sleepy Hollow Residences | live, registered, serials 97485683, 97882747, 90256728 | 36, 37, 41, 42, 43, 44, real estate development |
| NORTH LIGHT | Gordon Companies Inc. | live, registered, serial 86132095 | 28, artificial Christmas trees |

No live NORTHLIGHT registration in class 35 appeared on that page. That is **inconclusive**, not
clear: I read one page of one aggregator.

Confusion risk for a federal filing [inferred]: the register itself may be clear enough in class
35 to file. The larger exposure is common-law use. The Pennsylvania agency claims 25 years of
Northlight in advertising and web design, and the Arkansas studio sells our exact bundle. Prior
users keep their rights in their own trading areas and can oppose a registration. Remedy's class 42
registration covers game engine software, a different service, though an examiner will see it.
Even if every legal question broke our way, a buyer who searches "Northlight websites" finds a
page of other shops.

### 2.3 Domains

| Domain | Status | Label |
|---|---|---|
| northlight.com | registered 2003-05-30, Porkbun, nameservers at eftydns.com (Efty is a sales platform for domain investors); site returned HTTP 503 | [verified registry RDAP]; investor-held is [inferred] from the nameservers; price unknown |
| northlight.io | registered 2019-04-12, Namecheap, nameservers ns1/ns2.atom.com; root redirects to atom.com/name/northlight.io, a sale listing | [verified]; the listing page itself returned 403, price unknown |
| northlight.site | registered **2025-09-04**, Namecheap, default Namecheap nameservers, status autoRenewPeriod; whois.com: "already registered by someone else"; site returned HTTP 503 | [verified via who.is and whois.com]; the registrant is private |
| getnorthlight.com | registered 2025-04-08, Name.com, Vercel nameservers; root returned 404 | [verified]; someone else building on it is [inferred] |

`northlight.site` matters more than the .com. The PRD (section 5.1) and the business case
(section 5, Option C) put every preview at `{slug}.northlight.site`, and the outbound tests use it
as a fixture. STATE lists the product domain as "not started", and the registration predates this
project by a year. **Unless Brendan registered it, the preview host is not ours.** [inferred; only
Brendan can confirm]

### 2.4 Radio test

**Partial.** Heard once, it comes back as "Northlight", "North Light", "Northern Lights", or
"Northlite". The one-word versus two-word split alone would be survivable; "Northern Lights" is
the fork that sends a searcher somewhere else. [guess, untested with a real owner]

### 2.5 Verdict

Northlight fails the collision screen, and that is the rule that killed 32 other names below.
Keeping it is defensible in exactly one case: Brendan already owns `northlight.site` and accepts
sharing search results with seven other web shops. If he keeps it, the knockout search in section 5
stops being a formality.

One point in its favor, for completeness. "North light" is an architecture term, the north-facing
glazing of a sawtooth factory roof, so the name has a building-trades root that nobody on a phone
call will know. [guess, general knowledge, not sourced]

---

## 3. The slate

### 3.1 Survivors

| Name | Architecture | Why it fits | Radio | Collision screen | Trademark first pass | .com |
|---|---|---|---|---|---|---|
| **Truckdoor** | standalone, endorsed | The truck door is where a trades owner puts his own name and number. Nobody else's name goes there. Ownership, in his vocabulary. | pass (only ambiguity: one word or two) | no marketing, website or software user found across three searches; results are roll-up truck door makers [reported] | none: 0 results for TRUCKDOOR; for TRUCK DOOR only TRUCK DOOR MINDER, class 7, a freight door monitor [reported] | truckdoor.com for sale at HugeDomains, listed **$1,795** [verified]; gettruckdoor.com unregistered [verified, 404] |
| **Doorplate** | standalone, endorsed | The plate on the door with your name on it. Same ownership idea, and it fits a showroom or a law office as well as a roofer. | pass (one word or two) | none found; results are engraved door plate makers [reported] | none exact [reported] | doorplate.com parked on GoDaddy NameFind, for sale, price not retrievable (403) [verified registration]; getdoorplate.com unregistered [verified, 404] |
| **Yardlight** | standalone, endorsed | The light on the pole in the yard, on all night, seen from the road. Keeps the light idea in Northlight and says "someone is working here." It does not carry ownership. | pass (one word or two; "Yard Lite" possible) | no marketing, website or software user found; lighting stores dominate [reported] | YARDLIGHT, live pending, serial 97276867, classes 9 and 11, outdoor and security lighting, individual owner; REGAL IDEAS YARDLIGHT, pending, serial 99646669, class 11 [reported] | yardlight.com parked on GoDaddy NameFind, for sale, price not retrievable [verified registration]; getyardlight.com unregistered [verified, 404] |
| **North Local** | The North family | Says what it is and who makes it. The honest family option. | pass | no exact user found; neighbors are Straight North, OneLocal and LocaliQ [reported] | no exact mark; closest is LOCAL ON NORTH, class 43, restaurants [reported] | northlocal.com parked on Spaceship's sale lander, price unknown [verified registration] |

What each looks like in the two places the name works hardest [inferred]:

- On the phone: "This is Brendan from Truckdoor." "From Doorplate." "From Yardlight." "From North
  Local." Say each one out loud. North Local is the one that sounds like a department.
- On the receipt: "Truckdoor fee: $299/mo, Growth plan. Month to month. Cancel anytime."

Honest weaknesses:

- **Truckdoor** reads trades-only. The PRD's buyers also include marine dealers, showrooms and small
  professional firms (section 1). A searcher who types "truck door" gets roll-up door makers. Some
  will hear a parts supplier.
- **Doorplate** is quieter. It is the least memorable of the four and a little formal.
- **Yardlight** is live in someone's pending trademark application for lighting goods. That is a
  different class from ours, but the owner may object to use in marketing. It also argues
  presence, not ownership, which ranks lower in the wedge.
- **North Local** is descriptive, which makes it a weak mark on its own, and it walks straight into
  the Troy "North" problem in section 1.7.

### 3.2 Killed at the screen

Each of these failed on evidence, not taste. All [reported] unless marked.

| Name | Why it died |
|---|---|
| Chalkline | Chalkline.build, an AI workspace for commercial contractors; Chalk Line, a print and design house; Chalkline, casino promotions |
| Yardsign | the category word for sign printers; the buyer hears "sign company" |
| Freehold | Freehold, NJ agencies own the search; Freehold AI sells websites and apps to small businesses on the same "held outright" idea |
| Handover | Handover, AI reporting software for MSPs; several construction handover products |
| Deedwork | deedwork.com registered 2026-06-06 [verified] and serving a jobs site [reported]; meaning too obscure for this buyer |
| Truckside | the category word for truck-side advertising |
| Hired Hand | Hired Hand Websites, website software since 2009 |
| Journeyman | Journeyman Marketing, construction and trades marketing |
| On the Level | On The Level Marketing, website design |
| North & Main | North & Main, strategy, marketing and design |
| Due North | five or more Due North marketing or web shops, one in Northport, Michigan |
| Up North | Up North Marketing, web design |
| Northkey | NorthKey (thenorthkey.com), "Get More Jobs for Your Service Business" |
| Northpost | rhymes with Signpost, whose software Hibu bought; fails criterion 1.3 on sound alone |
| Northstead | pending NORTHSTEAD filings in classes 35 and 42 (Northstead Holdings) and 37, HVAC service (Spruce & Vine) |
| Kingpost | King Post Studio, web development, North Carolina |
| Cornerpost | CornerPost Marketing Communications, web design |
| Plumbline | Plumbline Agency; Plumbline Management; PlumbLine, an answering service sold to plumbers |
| Lotline | LotLine Studio, real estate marketing; several LotLine software products |
| One Owner | Hibu sells Hibu One and OneLocal sells local marketing; any "One" name sounds like the incumbent |
| Owned and Operated, and ownership phrases like it | ownedandoperated.com is a home-services marketing company |
| Handled | a home-services booking platform, acquired by UniGroup |
| Squared Away | Squared, a construction marketing agency, plus the pull toward Square |
| Frontage | Frontage Marketing Group |
| Lunchpail | Lunchpail Marketing, managed lead generation for home service businesses |
| Lamplighter | Lamplighter Marketing; Lamplight Creatives |
| Pilot Light | Pilotlight, a web application agency; Pilot Light Communications |
| Say So | Say So Marketing, Las Vegas, website design and local SEO |
| Worklight | IBM's Worklight mobile software |
| Sawhorse | Sawhorse, a marketing agency; Sawhorse Media |
| Gatepost | Gatepost, business software for trades that work a route |
| Keyhook | Keyhook, property management software |

### 3.3 Passed the screen, cut on merit

| Name | Why cut |
|---|---|
| Shoplight | only a UK lighting maker and a dead mark in the way, but "shop" reads as e-commerce, a PRD non-goal (section 3), and it is a weaker Yardlight |
| Rooftree | clean, but the word is archaic and reads roofer-only |
| Tenpenny | clean in our classes, but it spells two ways ("Ten Penny", "10 Penny"), which fails the radio test |
| Northyard | clean, and says nothing |

---

## 4. Recommendation

**First: Truckdoor.** It passes the radio test most cleanly and sticks after one hearing. It is a
concrete noun from the buyer's own day, and it carries the ownership claim without a word of
explanation. It had the cleanest screen of the 40. It is also the only survivor whose exact .com has
a public price, $1,795, so the lock-in cost is known today. What it costs: it is trades-coded. If
Brendan expects marine dealers and showrooms to be a real share of the book in year one, weigh that.
The endorsement line and the industry packs can carry the other verticals; the name will not.

**Second: Doorplate.** It carries the same ownership idea, it fits every vertical in the PRD, and it
screened clean. It gives up memorability for breadth. Pick it over Truckdoor if the first 25
prospects are not mostly trades.

**If Brendan wants continuity, Yardlight.** It keeps the light idea and the feel of the current
wordmark. It is third because of the pending lighting mark and because it argues presence rather
than ownership.

**Northlight is not recommended** for the reasons in section 2.5.

What I would not do: pick North Local, or any name built on "North", for the Troy reason in
section 1.7.

---

## 5. What Brendan must still do before lock-in, either way

1. **Run a real trademark knockout.** This memo read the first page of one aggregator. A knockout
   covers federal records in classes 35, 42 and 9, Michigan state registrations, and common-law use,
   and it is ideally run by an attorney. STATE open question 1 already requires it before either
   lock-in moment. Budget for it before the domain purchase, not after.
2. **Buy the domains the same day as the decision.** The .com, or the `get` variant if the .com
   price is wrong, plus the preview host (the `.site` equivalent). Sending domains for cold
   outbound are separate registrations on separate infrastructure and never the product or
   transactional domain (INV-8, business case section 6 item 4).
3. **Find out who owns `northlight.site`.** If it is Brendan, say so in STATE. If it is not, the
   preview host changes even if the name stays.
4. **Treat the rename as a sprint, not a find-and-replace.** STATE calls the name shallow in the
   code. Mostly true, with two exceptions that are compliance guards [verified by reading the code]:
   - `src/lib/providers/outbound/compose.ts`: `NAMES_US` accepts a from name only if it names
     "Northlight" or "The North" (INV-25, CAN-SPAM sender identity). The endorsed architecture keeps
     passing through "The North"; a bare new name would be refused.
   - `src/lib/pipeline/discover/fetcher.ts`: the crawler user agent must name Northlight, and a
     guard throws if it does not (INV-23). The crawler identifies itself by product name to every
     site it reads, so the string and the guard change together.
   - Also by name: `AD_DISCLOSURE` in `outbound/templates.ts`, the `DISCLOSURE_FEE` constant in
     the funnel spec, the "NORTHLIGHT PREVIEW" eyebrow in `docs/05-design-system.md`, and the
     `NORTHLIGHT_CRAWLER_CONTACT` variable.
   Both guards sit on compliance paths, so the compliance officer reviews the rename (CLAUDE.md,
   hive rule 6).
5. **Say the top two out loud to five trades owners.** Every radio-test grade in this memo is my
   judgment. [guess] Five phone calls would turn it into evidence.

---

## Sources

Registry and domain records, read 2026-09-24:

- https://rdap.verisign.com/com/v1/domain/northlight.com (and the same path for every .com above)
- https://rdap.identitydigital.services/rdap/domain/northlight.io
- https://who.is/whois/northlight.site
- https://www.whois.com/whois/northlight.site
- https://www.hugedomains.com/domain_profile.cfm?d=truckdoor.com

Pages read at the source:

- https://buildwithnorthlight.com/
- https://www.softwareadvice.com/product/671941-Northlight/
- https://en.wikipedia.org/wiki/North_(payment_processing_company)

Trademark aggregator, first results page only:

- https://www.trademarkia.com/search/trademarks?q=northlight
- https://www.trademarkia.com/search/trademarks?q=truckdoor and ?q=truck%20door
- https://www.trademarkia.com/search/trademarks?q=doorplate and ?q=door%20plate
- https://www.trademarkia.com/search/trademarks?q=yardlight
- https://www.trademarkia.com/search/trademarks?q=northstead
- https://www.trademarkia.com/search/trademarks?q=shoplight
- https://www.trademarkia.com/search/trademarks?q=north%20local
- https://trademarks.justia.com/858/03/northlight-85803894.html

Collision evidence from search results, [reported]:

- https://www.northlightadv.com/
- https://www.northlightwebstudio.com/services
- https://nextdoor.com/pages/northlight-digital-solutions-llc-saint-paul-mn/
- https://www.yelp.com/biz/northlight-web-site-design-group-waldoboro
- https://northlightcreative.com/
- https://www.northlightmarketing.com/
- https://www.linkedin.com/company/northlight-solutions-group
- https://northlightllc.com/
- https://thenorthalliance.com/about-us
- https://chalkline.build/
- https://freehold-ai.com/
- https://www.capterra.com/p/10040272/Handover/
- https://www.hiredhandsoftware.com/
- https://www.journeymanmarketing.ca/
- https://onthelevelmktg.com/
- https://www.northmainstrategy.com/
- https://www.duenorthmarketing.net/
- https://thenorthkey.com/
- https://thenorthstead.com/
- https://www.linkedin.com/company/king-post-studio
- https://www.cpostmarketing.com/services/
- https://plumblineagency.com/
- https://uselotline.com/
- https://www.onelocal.com/
- https://www.ownedandoperated.com/post/home-services-marketing-software
- https://www.cbinsights.com/company/handled
- https://www.squared.marketing/
- https://frontagemarketing.com/
- https://lunchpailmarketing.com/
- https://lamplightermarketing.com/about-us/
- https://www.gopilotlight.com/
- https://www.zoominfo.com/c/say-so-marketing-llc/371516579
- https://techcrunch.com/2012/01/31/ibm-buys-html5-app-development-company-worklight-to-expand-mobile-enterprise-services/
- https://www.zoominfo.com/c/sawhorse/467286519
- https://getgatepost.com/
- https://www.crunchbase.com/organization/keyhook
- https://uk.linkedin.com/company/shoplight-ltd
