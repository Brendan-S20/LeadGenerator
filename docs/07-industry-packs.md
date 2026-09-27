# CustomerReady: industry packs

**Implementation: `src/lib/industry/packs.ts`.**

A generic local business template loses to a specialist one. The organizing variable is **what the
buyer is afraid of**, and it differs completely by category. Fear determines the section order, the
dominant conversion action, and which proof is non-negotiable.

A pack is not a skin. It carries eight things:

1. **Core fear**, stated in one sentence. Everything else derives from it.
2. **Home section order.** Cut from the tail when facts are thin, never from the head.
3. **Required sections.** Missing one fails the build. This is how onboarding learns what to collect.
4. **Primary and secondary conversion actions**, plus banned CTA labels.
5. **Word budget and reading grade ceiling**, from the conversion evidence.
6. **Allowed themes.** The planner picks within the set.
7. **Imagery direction**, fed to the sourcing step.
8. **Compliance rules** on top of the universal ones.
9. **`requiredData`**, the business_facts fields the pack cannot publish without. This list is the
   onboarding checklist: it is what the owner has to give us before a site can exist at all.

---

## The six

| Pack | Core fear | Dominant action | Non-negotiable |
|---|---|---|---|
| **trades_emergency** | Nobody will actually come out | Call | Availability promise, reviews, service area |
| **trades_replacement** | Ripped off, damage hidden, price triples | Free estimate | License number, before and after with towns, price ranges |
| **showroom_retail** | Wasted trip, wrong choice | Visit or book | Browsable catalog, showroom logistics, brands carried |
| **auto_marine** | Sold repairs I do not need | Book appointment | Specialties, named techs, approval policy, diagnostic fee |
| **professional_b2b** | Out of their depth, unaffordable | Consultation | Practitioner bios, fee structure, jurisdiction disclaimers |
| **medical_dental** | Pain, cost, wrong insurance | Request appointment | Insurance accepted, team, office interior, new patient info |

### trades_emergency
Split out from replacement because the buyer is in a different state entirely. Repair and
maintenance converts roughly three times better than discretionary renovation, and implied urgency
is the reason. **[M]** The hero leads with availability, the call bar is mandatory, and the form is a
distant secondary. Plumbing and appliance repair searchers are the most call-prone of all home
services. **[C]**

### trades_replacement
The only category where a stranger brings heavy equipment onto the property, the work is invisible
once finished, and scope genuinely can change mid-job. **Physical accountability is the entire
sell.** Financing is promoted unusually high because contractors who always offer it close at 49
percent versus 38 percent. **[C]** Before and after with town captions is the signature proof, and
it is **[I]**, mechanism-strong and unmeasured; anyone quoting a percentage is inventing it.

Michigan rule that shapes the template: a residential builder or M&A contractor **must** show the
licensed name, license number and an actual street address in advertising. R 338.1532(1). A phone
number or PO box alone is expressly insufficient. The gate blocks publication without it.

### showroom_retail
The only category where the website's job is **not** to close the sale, and the only one where
inventory breadth is itself the conversion asset. 77 percent of furniture-intending consumers prefer
to buy in a physical store. **[C]** Marine dealers are the extreme case: a boat dealer site without
browsable units is functionally broken.

This is also the one place brand logos genuinely work, because they are marks the buyer already
recognizes, which is exactly CXL's condition for logos having an effect. **[M]**

### auto_marine
The fear is information asymmetry, not disappearance. The antidote is **named, certified technicians
with faces** and a stated approval policy: we photograph what we find, text it to you, and do not
start until you approve. Nothing else on this list needs that as a headline element. The diagnostic
fee is stated, because hiding it is the biggest call killer in the category.

### professional_b2b
**The individual practitioner is the product.** Bios are a conversion section, not an About page.
Legal is the one vertical where longer copy wins, around 600 words, and where harder reading level
correlated with better performance, though weakly enough that we still default to plain.

Legal also has the largest mobile gap of any industry measured, 88 percent mobile traffic, and it is
the one vertical where mobile **converts better** than desktop, 21 percent versus 15.9 percent.
**[M]** That is the clue for every other pack: mobile converts fine when the action is a tap to call.

Criminal defense and personal injury behave like emergency trades. Branch accordingly.

### medical_dental
Insurance acceptance is a hard binary qualification gate, so it sits near the top, above services
and above reviews. A patient whose plan is not taken is not a lead at any price.

This pack carries the strictest rules in the product. Patient testimonials and clinical before and
after photos require a recorded signed HIPAA authorization. Reviews default to first name and last
initial with no clinical detail. **Owner responses are never rendered**, because a reply confirming
somebody is a patient is a disclosure. No third-party tags on any page with a symptom or appointment
form. No urgency components at all.

Dental sits below the healthcare median at 4.3 percent conversion while mobile drives roughly seven
times the traffic of desktop. **[M]** That gap is a measurable opportunity, not a mystery.

---

## Stock subjects (INV-29, ADR-0020)

**Implementation: `src/lib/industry/stock-subjects.ts`**, `STOCK_SUBJECTS: Record<PackId, ...>`, kept
out of `packs.ts` the way `SLOTS` is, so a new pack fails to compile until it has an allowlist.

Stock never shows the business. Each pack has four to six search subjects, sky, water, light and
material close-ups, each vetted against INV-29's test: would a reasonable visitor read this image as
this business's own work, results, people, customers, premises, vehicles, equipment or location? The
test runs per pack, because the finished result differs by trade. Shingles, concrete, wood grain and
glass are all refused on `trades_replacement` because they are that pack's product. Every material
texture is refused on `showroom_retail` because it is merchandise. Standing water is refused on
`trades_emergency`, where it passes for a flood, and allowed on `medical_dental`. Each subject
carries a fixed alt template, what the operator must still reject, and its eligible kinds. Flat
surfaces and square-only subjects are kept, reserved for the deferred backdrop kind. Near misses are
recorded with reasons, and per-pack barred words are test-enforced against every query and alt.

Evidence: NN/g's eyetracking finds purely decorative images "completely ignored" **[M]** for
attention, with no conversion measure. Nothing found measures texture or atmosphere imagery, so the
mood fit is **[I]**. The allowlist bounds what may appear. It is not a reason to fill a position.

---

## Adding a pack

1. Write the core fear first. If you cannot state it in one sentence, you do not understand the
   category well enough to build for it.
2. Derive the section order from the fear, not from what other packs do.
3. Decide the required set. Be strict: the required set is what onboarding will be forced to collect,
   and a pack that requires nothing produces sites that prove nothing.
4. Set the word budget and reading grade from `docs/06-conversion-standard.md`, not by feel.
5. Research the compliance rules for that industry in Michigan before writing a line of copy. The
   consolidated rule table is in `docs/03-compliance.md`.
6. Build both fixtures, an ordinary one and a deliberately thin one, and look at the screenshots.

## Packs not yet built

Restaurants and personal services, which have a different conversion action again, usually a
booking or a menu view rather than a call. Home services subscription work such as lawn and pest,
where the buyer is choosing a recurring relationship. Fitness and studios. Each needs its own fear
statement before it gets a section order.
