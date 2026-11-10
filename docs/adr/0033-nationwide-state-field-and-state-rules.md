# ADR-0033: Nationwide service, a state field, per-state license rules, owner time zones

- Status: **Accepted** 2026-10-17. Migration 0030 is APPLIED to elbcbgvlkhavoebnepes on 2026-10-17
  as version 20261018000516 (name 0030_business_state), after a BEGIN ... ROLLBACK dry run.
- Date: 2026-10-17
- Related: ADR-0003 (render from confirmed facts), ADR-0032 (trade start form), docs/03 K3-H1 and
  SG3 (both amended 2026-10-17), INV-11, issue #35.

## Context
Brendan decided on 2026-10-17 that CustomerReady serves local trade businesses anywhere in the
United States. The code assumed Michigan in several places: the hero eyebrow, a photo prompt that
fell back to "Michigan", a QA gate that blocked every replacement trade on a Michigan rule, a
/start form that required a license number for roofing anywhere, sample phones held to Metro
Detroit area codes, and owner facing dates fixed to America/Detroit.

## Decision
1. **One state list.** `src/lib/geo/us-states.ts` holds the fifty states plus DC: code, name, and
   the time zone owner facing times use. A state that spans zones uses its most populous one.
   `normalizeState` reads a code or a full name, case blind. The discover extractor, the stock alt
   check and the discover schema read this list instead of keeping their own.
2. **Both sign up forms ask for the state.** A required native select on the home waitlist form
   and on /start ("Pick your state."). Migration 0030 adds a nullable `state` column with a CHECK
   of the 51 codes to `interest_submissions` and `trade_intake_requests`. Nullable because rows
   already exist; the app requires it on every new submission. The adapter reads and writes the
   column, so **0030 is applied before this code serves on postgres**.
3. **License display rules are per state.** `STATE_LICENSE_RULES` in
   `src/lib/industry/state-rules.ts`, keyed by state code. Today only Michigan has one: R
   338.1532(1) for `trades_replacement` (licensed name, license number, street address). /start
   requires the license number only when the chosen state has a rule for the trade's pack. The QA
   gate blocks (`INV-11 mi-builder-license`, `mi-builder-address`) only when the business's state,
   `business_facts.region` normalized, has the rule. A known state with no rule for the pack gets
   a warning, "Check this state's license display rule before publishing.", and never a block.
   An unknown state (region missing or unreadable) blocks for any pack that some state has a
   rule for (`INV-11 state-unknown`, "Add the business's state before publishing."), because
   a blank region would otherwise let a Michigan builder publish without the license block. A
   pack with no state rule anywhere gets neither.
4. **The FTC is the floor everywhere.** Packs, offers and the gate cite FTC Act section 5 and the
   FTC Guides the offer checks already follow. Michigan's rules stay as Michigan's. A new state's
   consumer protection and home improvement rules get reviewed by Brendan before the first site
   there, and any rule that comes out of that lands in `STATE_LICENSE_RULES` with its citation.
5. **Owner facing times use the business's own zone.** `ownerTimeZone(facts.region)`, Eastern when
   the state is unknown. Applied to the account notices and billing lines, the rebuilt notice, the
   operator pause and cancel notices, and the account page (the domain check shows the zone's own
   short name, like CDT). The zone is a parameter with an Eastern default, so a caller without
   facts keeps working. Ops pages stay Eastern. The owner's lead week was first left Eastern
   under ruling LC-K2 until a new ruling moved it. Brendan's row 20 ruling on issue #35
   (Oct 17, 2026) is that move: the owner's weekly request counts are cut on Monday 00:00 in
   the business's own zone, Eastern when the state is unknown (`ownerWeeklyCounts` takes the
   zone, and `/account` passes `ownerTimeZone(facts.region)`).

## Consequences
- A site outside Michigan publishes without a license block, with a warning an operator reads.
- A `trades_replacement` site with no readable state does not publish until the state is added.
- A business with no state reads Eastern times, which is what every notice said before.
- The stock removed notice still dates in Eastern; its validator recomposes the text, so moving
  it needs the zone carried in the message data. Left for a follow-up.
- Practice area source labels (row 22 of issue #35) are not renamed here: migration 0023's
  applied CHECK and the postgres reader pin the current names.
