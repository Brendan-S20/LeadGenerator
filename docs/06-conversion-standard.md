# CustomerReady: the conversion standard

**Evidence graded. Verified 2026-09-20. Sources in `docs/research/sources.md`.**

Labels used throughout: **[M]** measured, controlled test or large sample with disclosed
methodology. **[C]** credible correlation, real data but observational or self-reported.
**[I]** industry consensus, plausible mechanism, no published measurement. **[X]** cargo cult,
widely repeated, evidence absent or traces to nothing.

The point of grading is that the generator should enforce the **[M]** findings absolutely and hold
the **[I]** ones loosely. Most of what agencies sell is **[I]** or **[X]**.

---

## 1. The four findings that drive the defaults

These are the highest-leverage facts in the whole corpus. They are enforced in `src/lib/pipeline/qa.ts`,
not left to the model.

1. **Reading level beats almost every other on-page variable. [M]** Unbounce, roughly 41,000 landing
   pages: copy at fifth to seventh grade converts at 11.1 percent, about 56 percent better than
   eighth to ninth grade and more than double "professional" language. In commercial and
   professional services the drop from fifth-to-seventh to eighth-to-ninth is 49 percent. In
   healthcare it is 48 percent, and 55.6 percent at tenth to twelfth grade. This is the single
   largest documented effect available and it is perfectly automatable. **The gate computes
   Flesch-Kincaid and blocks at the pack ceiling plus two.**

2. **Word count has a real optimum and it is short. [M]** Professional and commercial services 275
   to 745 words, target around 500. Healthcare 355 to 1,020. Legal around 600, one of the highest of
   any vertical. **Each pack carries its own budget and the gate enforces the ceiling.** Review
   bodies are excluded from the count: they are the customer's words, not marketing copy, and
   counting them would push the generator to show fewer reviews.

3. **Speed is a conversion input, not hygiene. [M]** Google and Deloitte, 37 brands, 30 million plus
   sessions: a **0.1 second** mobile improvement produced a **21.6 percent increase in lead form
   progression to submission**. That is why these sites ship zero JavaScript and why a chat widget
   on first paint is measurably more expensive than the chat widget is worth.

4. **Five reviews is the threshold, and 5.0 stars is worse than 4.7. [M]** Northwestern Spiegel:
   purchase likelihood at five reviews is 270 percent greater than at zero, with sharp diminishing
   returns after. Likelihood peaks in the **4.0 to 4.7** band and declines approaching 5.0. The
   effect is far stronger on expensive items, 380 percent versus 190 percent. **Display the true
   average, never round up, and never suppress the four-star reviews.** Suppressing them is also an
   FTC problem. See INV-4.

## 2. The attention budget

NN/g eye tracking: **57 percent of viewing time is above the fold, 74 percent within the first two
screenfuls, 65 percent in the top 40 percent of the page. [M]** You have about two screenfuls of
real attention. Everything past the third screenful is reassurance for people already scrolling
with intent, not persuasion for skeptics.

**Build rule: when the confirmed facts are thin, cut from the tail of the pack's section order,
never from the head.**

## 3. The hero

Five slots, every one of them fillable from structured facts:

| Slot | Content | Why |
|---|---|---|
| Identity line | Trade plus city, as an eyebrow | Clear and complete information is the number one contact-decision factor, 32 percent. **[C]** |
| Headline | The specific differentiator, with a number or a date | Specificity is the only thing that survives a skeptic. Section 5. |
| Lead | Two sentences, what you do and for whom | |
| Actions | Primary and secondary, per pack | Major CTAs above the fold. **[M]** |
| Proof strip | Rating and count, license number, years | Review presence is the highest-leverage proof element. **[M]** |

**The phone number appears three times: header, hero, and a bar fixed to the bottom on mobile.**
It is text, it is `tel:` linked, and it is never an image. 75 percent of consumers decide which
business to use in under 30 minutes and 28 percent in under five. **[C]**

On the sticky mobile call bar specifically: **there is no published lift figure for local service
sites. [X] for any percentage you have seen.** The mechanism is sound, the attention data supports
it, so we ship it at 56 pixels with one primary and one secondary action. We do not quote a number
to customers.

## 4. Trust elements, ranked by evidence

**Tier 1, build always. [M]**
Star rating and review count on page. Long detailed review text, not truncated. Testimonials with a
photo of the person, which CXL found significantly more memorable, p=0.0035, with the headline
finding that photos are memorable and logos and numbers are not. Clear and complete information.
Clear pricing, the number three contact factor at 29 percent. A fast page. No typos and no broken
links, which NN/g names as a fast credibility killer and which for an auto-generation product is an
existential QA requirement. Authentic work photos over stock, which NN/g names as actively
trust-destroying when generic.

**Tier 2, credible correlation. [C]**
Financing availability: contractors who always offer it close at **49 percent versus 38 percent**,
and leading with a monthly payment yields 42 percent financed sales versus 21 percent leading with
total price, across 1,000 plus contractors. Presenting four or more options closes at **52 percent
versus 42 percent**, and only 10 percent of contractors do it. Years in business. A license number
rendered as an actual number. A response-time promise.

**Tier 3, plausible and unmeasured. [I]**
Team and owner photos. **Before and after galleries: despite being the single most recommended
element in contractor marketing, there is no controlled test anywhere.** The mechanism is excellent
and we build it. Anyone quoting a percentage for before-and-afters is making it up.

**Tier 4, do not build. [M] against, or [X].**
Generic association and BBB logo walls: CXL measured low-profile logos as the worst-performing
social proof tested. Security badges on a contact form: that research is about checkout card theft
and does not transfer. "Licensed, bonded and insured" as a bare phrase: every competitor says it, so
it carries no discriminating information. The license *number* is the signal. Stock photos of models
in branded uniforms. Round unverifiable customer counts.

## 5. Specificity over superlatives

The master rule, and the one that governs every string the generator emits. Superlatives are
unfalsifiable, therefore uninformative, therefore ignored. Specifics are falsifiable, therefore
costly to fake, therefore credible.

| Banned | Emitted instead |
|---|---|
| Quality workmanship | We tear off to the deck. No layovers. |
| Serving the area for years | Since 1998. Family run. |
| Competitive pricing | Most full replacements here run $11,000 to $19,000. |
| Fast, friendly service | We answer the phone. Missed calls get a callback in 15 minutes. |
| Thousands of satisfied customers | 1,412 roofs on the east side. |
| Fully licensed and insured | Michigan Residential Builder #2102214887. $2,000,000 liability. |

Note the round-number problem: "1,400+" reads as marketing, "1,412" reads as a record somebody
keeps. The gate warns on rounded or open-ended counts.

## 6. Social proof: crowds versus neighbors

Aggregate stranger proof is decaying. Only **42 percent of consumers now trust reviews as much as
personal recommendations, down from 79 percent in 2020. [C]** That is a 37 point collapse driven by
fake-review awareness.

What has not decayed is proof from people the reader might actually know. **The review component
renders the reviewer's town and job type, not just a name and stars.** In a small town, "Dale R.,
St. Clair Shores, roof replacement, June 2026" is functionally a personal recommendation. This is
the highest-value, lowest-cost differentiator available to a site generator, because national
templates never do it.

Also: 74 percent of consumers check two or more review sites. **[C]** Show the platform mark and
link out. Making the proof checkable is the point.

## 7. Pricing

**[C]** Clear pricing is the number three contact-decision factor at 29 percent, and NN/g names
upfront disclosure of pricing as one of four core credibility factors. **[X]** for any specific lift
claim from publishing prices, because no controlled study exists.

What we build: **a range, the three or four things that move it, and what is included.** Not a bare
number, not "call for pricing." A range qualifies out tire-kickers, which protects the scarcest
resource a small contractor has, which is estimate slots.

Anchoring: quote the high number first, then the real one. "A full replacement is $11,000 to
$19,000. Most of what we see needs $600 to $2,400 of repair." The high anchor makes the real number
feel like relief and signals you will not oversell, which is the exact fear.

## 8. Urgency, and the sleaze boundary

The evidence here is unusually clean. A controlled experiment on deceptive countdown timers, N=245,
found the timer **added nothing over the discount alone** while producing explicit participant
descriptions of the site as manipulative and deceptive. **[M]** Zero measured upside, measured
downside.

Real urgency does convert: repair and maintenance, which is genuinely urgent, converts about three
times better than discretionary renovation. **[M]** The urgency that works is the buyer's own,
surfaced. Not urgency we invent.

**Ships:** real capacity ("booking into the week of November 3"), real seasonal deadlines ("concrete
pours stop around November 15 here"), real program deadlines, real consequences of delay, real
response speed.

**Never ships, at all:** countdown timers, "only 3 spots left", permanent sale banners, exit-intent
discount popups, fake visitor counters. In a town where the owner runs into customers at the grocery
store, reactance costs referral volume that an anonymous brand would never lose. The medical and
dental pack ships no urgency components of any kind.

## 9. CTA language

The one real head-to-head on a local service business, six months, four variants: **"Free Quote"
2.31 percent, "Get Price" 2.12 percent, "Free Estimate" 2.10 percent, "Get a Quote" 2.06 percent.
[C]** Single business, click-through not booked jobs. The readable signal is that **the word "Free"
carried the gain and the noun was noise.**

The "first-person CTA increases clicks 90 percent" claim is one 2013 SaaS test, never replicated.
**[X]** as a general rule.

Two rules hold across the evidence: **name the deliverable, and state the commitment level
accurately.** "Get My Free Roof Estimate" beats "Get a Free Estimate" beats "Free Estimate".
**"Submit" is banned globally** because it describes what the form does, not what the buyer gets.
Per-pack labels live in `src/lib/industry/packs.ts` and the gate enforces the ban list.

## 10. Mobile

Mobile is **73 to 88 percent of traffic** for these categories, and it **converts worse everywhere
except legal**: commercial and professional services 11.6 percent desktop versus 8.3 percent mobile,
a 40 percent gap. Healthcare desktop converts 22 percent better. Legal inverts, 21 percent mobile
versus 15.9 percent desktop, plausibly because legal mobile traffic is distress traffic that
converts on a call. **[M]**

That 40 percent gap is an unoptimized mobile experience, not a law of nature, and closing part of it
is the clearest quantified value this product has. The legal exception says how: mobile converts
fine when the conversion action is a tap to call.

Bounce causes, ranked by evidence strength: slow load **[M]**, reading level **[M]**, service area
ambiguity **[I]** but trivially fixable, no price signal **[C]**, phone not tappable **[I]**, form
too long, 17 percent abandon on perceived length **[M]**, stock photography and generic copy
**[M]**, mobile interstitials **[C]**.

## 11. The answer-rate problem

**18 percent of home services calls go unanswered on weekdays and 41 percent on weekends, and 75
percent of consumers hang up within 10 minutes on hold. [C]** Roughly 40 percent of home services
consumers who call from search make a purchase. **[C]**

A perfect website feeding a phone nobody answers on Saturday is the modal failure in this market.
The highest-return feature CustomerReady could attach is not a design element, it is missed-call-to-text
and after-hours capture. It is in the backlog for exactly this reason.

## 12. Claims we will not repeat to customers

Multi-step forms convert 300 percent better **[X]**, one blog post with confounded cases. First
person CTAs plus 90 percent **[X]**. Respond in five minutes for 21 times the qualification **[X]**.
88 percent of local mobile searchers call within 24 hours **[X]**, a chain of restatements to a 2014
study. Phone calls are worth 10 to 15 times web leads **[C]** at best, and confounds channel with
buyer intent. Sticky call bars increase calls by any specific percentage **[X]**. Before and after
photos increase conversion by any specific percentage **[X]**. Trust badges on a lead form **[X]**.
Video increases conversion 80 percent **[X]**.
