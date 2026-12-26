import { START_FORM_LIVE } from "@/app/_lib/intake/flag";
import { PUBLIC_SITES_INDEXABLE } from "./launch-flags";

/**
 * Landing page lines that compliance approved as re-cuts, one constant each so
 * the page renders them and `../page.test.ts` pins them against the ruling
 * text in docs/03 from the same source. Both come from growth's option A,
 * approved verbatim (docs/03-compliance.md, INV-28, "Status 2026-09-27, the
 * sprint gg copy and wave A reviewed before push", "Growth's two re-cuts
 * (copy-funnel-spec 8.2 and 8.3), approved verbatim, option A each"). They
 * ship together, in one change, because until both land the page says the
 * domain is registered to the buyer and also says the domain is Coming.
 */

/**
 * docs/copy-funnel-spec.md section 8.2: the hero panel's title, and its
 * aria-label, the same words. The retired title and aria-label claimed
 * present ownership from the first day over a Domain row that is now
 * conditional (the spec keeps their text as the record).
 *
 * Coupling, as growth wrote it and the ruling binds: the title rests on four
 * facts (a domain we register goes in his name, and one he brings we never
 * hold; we never own the site or the writing; the photo consent takes a
 * permission, not a title; INV-5 limits us to manager access on a profile).
 * If the consent wording ever takes more than a permission, or INV-5 ever lets
 * us take ownership of a profile, or any domain is ever registered to The
 * North, this title is withdrawn in the same commit.
 */
export const OWN_PANEL_TITLE = "What we never own";

/**
 * docs/copy-funnel-spec.md section 8.3: the proof strip's first cell. The
 * retired cell stated as present a domain registered to the buyer, while the
 * page's own ladder labels the domain Coming (PS6).
 *
 * Coupling: the caption's first sentence is `EXPORT_SITE_NO_DOMAIN`'s
 * ownership clause and its second rests on INV-5. If either changes, this
 * cell is withdrawn in the same commit. When a buyer's purchase includes the
 * domain flow (`PURCHASE_INCLUDES_DOMAIN_FLOW` in `src/lib/render/html.ts`),
 * the cell may take a domain claim back, re-cut by growth and reviewed by
 * compliance in that commit.
 */
export const PROOF_OWNERSHIP_CELL = {
  figure: "Yours, not ours",
  caption: "The site and the writing are yours. We never ask to own your Google profile.",
} as const;

/**
 * docs/copy-funnel-spec.md section 8.6, the rankings answer's middle, growth's
 * proposal A approved verbatim (docs/03, INV-28, "The landing FAQ rankings
 * answer ... ruled 2026-09-27"). It replaces a sentence that described
 * carrying a buyer's old page addresses over and redirecting them: a move onto
 * his own domain, which the ladder labels Coming (PS6), done by code that does
 * not exist (PS1). Each clause is true today: purchase publishes nothing, no
 * feature writes to a customer's current site (DISCOVER only reads, INV-23),
 * and the private link is the ladder line's claim.
 *
 * Issue #128 and #41: published sites are public on customerready.app, and
 * each one sends noindex until that site is approved for indexing
 * (`siteListed`), so the last two sentences say who can open the site and
 * when search engines are told not to list it.
 */
export const RANKINGS_NOTHING_MOVES: string = PUBLIC_SITES_INDEXABLE
  ? "Signing up does not change your current site. Once your plan is serving the site we build, anyone with its address can open it. Search engines are told not to list it until you approve it."
  : "Signing up does not change your current site. Once your plan is serving the site we build, anyone with its address can open it. Search engines are told not to list it unless we have approved that site for indexing.";

/**
 * The interest form's interim pair, approved verbatim by the compliance office
 * (docs/03-compliance.md, INV-25, "Ruling 2026-09-29 (sprint kk), the preview
 * link a visitor asks for on our own form (F1)", "The form's words, ruled").
 * They replaced the 8.7 body and register lines (spec 12.11 keeps their
 * text), which promised a build and a send that have no path:
 * `/api/interest` records a row and sends nothing.
 *
 * Coupling: neither line says "link", because under R5 the one message may
 * carry none. "Once" binds R2 from today. The live pair replaces these only
 * when R1 to R8 hold, drafted by growth and reviewed with the template.
 *
 * Issue #53: both retire with the old form. Once `START_FORM_LIVE` is on the
 * form band links to /start and neither line renders.
 */
export const INTEREST_BEFORE_SUBMIT =
  "Leave your business and your email. We're not building sites from this form yet. When we are, we'll email you once.";

export const INTEREST_AFTER_SUBMIT =
  "Thanks, we saved your request. Nothing is on its way yet. When we can build your site, we'll email you once.";

/**
 * Issue #131, Path A: the same form while live billing has the pricing pill
 * at "For sale now". It no longer says we are not building sites; it takes a
 * request and promises the same one email. Exact wording waits on Brendan's
 * visual pass.
 */
export const INTEREST_BEFORE_SUBMIT_SALE =
  "Leave your business and your email, and we'll email you once about starting your site.";

export const INTEREST_AFTER_SUBMIT_SALE = "Thanks, we saved your request. Nothing is charged. We'll email you once about starting your site.";

/** The band's lead before submit: the sale line while live billing is on, the shipped line otherwise. */
export function interestBeforeSubmit(billingLive: boolean): string {
  return billingLive ? INTEREST_BEFORE_SUBMIT_SALE : INTEREST_BEFORE_SUBMIT;
}

/** The band's lead after submit, keyed the same way. */
export function interestAfterSubmit(billingLive: boolean): string {
  return billingLive ? INTEREST_AFTER_SUBMIT_SALE : INTEREST_AFTER_SUBMIT;
}

// ---------------------------------------------------------------------------
// Landing v2, docs/03-compliance.md "Ruling 2026-09-29 (sprint kk3): landing
// v2 copy, docs/copy-funnel-spec.md section 12". Every string below is quoted
// there as `Approved: "..."`, one constant each, imported by the page and
// never retyped. `../page.test.ts` finds each one in the ruling, whitespace
// collapsed, and fails any rendered sentence that is not in the approved set.
// The conditions that decide which of a pair renders live in
// `./landing-conditions.ts`, never here.
// ---------------------------------------------------------------------------

/**
 * K3-H1, as amended 2026-10-17 (issue #35, ADR-0033): we serve local
 * businesses anywhere in the US. It names the reader, not us. The headline
 * below does not say it again. Amended 2026-11-16 (issue #240, Brendan: open
 * sign-up to any business): `/start` takes any local business through its
 * "Other business" choice, so the eyebrow no longer names trades.
 */
export const HERO_EYEBROW = "For local businesses across the US";

/**
 * The hero headline. It replaced K3-H2's "See your finished website before you
 * pay for it." (issue #26, Keeper's review of PR #27): the hero button lands on
 * the waitlist form, so no visitor can see a site before paying today. K3-H2
 * returns only when a visitor can get a preview from this page. "Coming soon." came off
 * on Brendan's go of 2026-10-18 (PR #50): the product no longer calls itself coming soon.
 */
// Issue #240 (Product review 5924792743 on PR #241): "trade" came off with the eyebrow's, so the hero does not contradict itself.
export const HERO_HEADLINE = "Websites for local businesses.";

/** K3-H3, the changed subhead. Not "facts you confirm", not "No contract." */
export const HERO_SUBHEAD =
  "We write it from what is public about your business, and we host it. No setup fee. No long-term contract. No sales call.";

/**
 * K3-H4. The ruling pins the $149 wording; the figure is read from
 * `tierById("foundation")`, so a price change fails the pin until the new
 * line is ruled.
 */
export function heroPriceLine(foundationPriceUsd: number): string {
  return `Plans start at $${foundationPriceUsd}/mo. Month to month. Cancel anytime.`;
}

/**
 * The hero button. It replaced K3-H5's "Ask for Yours" (issue #26): the button
 * lands on the waitlist form, which builds nothing yet, so it says that.
 * "See Yours First" returns only with version L of the form.
 *
 * Issue #53: keyed on `START_FORM_LIVE`, so the button never says "waitlist"
 * once it opens a working form, and never offers a start before there is one.
 */
export const HERO_BUTTON_WAITLIST = "Join the waitlist";
export const HERO_BUTTON_START = "Get your site started";
export const HERO_BUTTON = START_FORM_LIVE ? HERO_BUTTON_START : HERO_BUTTON_WAITLIST;
/** Issue #131: live billing with the start form off. The hero lands on the same request band as the cards. */
export const HERO_BUTTON_SALE = "Request your site";

/** The hero button for a render: start form first, then live billing, then the waitlist. */
export function heroButton(billingLive: boolean, startFormLive: boolean = START_FORM_LIVE): string {
  if (startFormLive) return HERO_BUTTON_START;
  return billingLive ? HERO_BUTTON_SALE : HERO_BUTTON_WAITLIST;
}

/** Directly under the hero button, above the price line. */
export const HERO_LOOK_FIRST = "You can look at it before you pay, and nothing is charged.";

/** 12.5, heading approved as drafted. */
export const WHAT_YOU_GET_HEADING = "What you get the day you pay";

/** K3-D1, without its "see all of it before you pay" clause (issue #26): no visitor can see a site from this page yet. */
export const GET_WEBSITE =
  "A website written from what is public about your business. No made-up reviews, awards or licenses.";
/** K3-D2. Renders only under `PAGE_SET_RULE_CONFIRMED`. */
export const GET_PAGES =
  "Pages for your services, about your business and how to reach you, when there is enough to fill them.";
/** K3-D3. Renders only under `PHONE_EVERY_PAGE_CONFIRMED`; otherwise `GET_PHONE_IF_ANY`. */
export const GET_PHONE_EVERY_PAGE = "Your phone number on every page, and a button to call you on phones.";
/** K3-D3's pinned fallback. */
export const GET_PHONE_IF_ANY = "Your phone number on every page, if you have one, and a button to call you on phones.";
/** K3-D4. Renders only under `QA_EVERY_PAGE_CONFIRMED`. */
export const GET_CHECKED =
  "Short pages in plain words. Every page is checked for reading level and length before you see it.";
/** K3-D5. */
export const GET_HOSTING = "Hosting, with a secure connection. You never touch a server.";
/** K3-D6. Under `FOUNDATION_PHOTO_SENTENCE`'s condition (L10-gg2): cut, not softened. */
export const GET_PHOTO_LINK = "A link to add photos from your phone.";

/** K3-W1, live. Renders only when a live checkout session would be created. */
export const STEP_PAY_LIVE = {
  title: "You pay, if you want it.",
  body: "Pick a plan. You enter your card on a checkout page run by the company that takes card payments. Nothing is charged until you confirm there.",
} as const;
/** K3-W2, test mode. */
export const STEP_PAY_TEST = {
  title: "You pick a plan.",
  body: "Billing is in test mode today. No card is charged.",
} as const;
/**
 * K3-W3. Title, then the after-you-pay sentence, then
 * `FOUNDATION_PHOTO_SENTENCE` imported (not here), then the cancel sentence,
 * which rests on L10-gg6. The timing sentence waits on Brendan.
 * Issue #128: `stays` no longer says private link. The outreach notice comes
 * off once the owner pays (ADR-0034 decision 13), and after purchase a publish
 * needs the owner's review (decisions 2, 5 and 15).
 */
export const STEP_AFTER = {
  title: "After you pay.",
  stays:
    "If we published your site before you paid, the note saying you have not reviewed it comes off. Nothing new goes public until you look it over and confirm.",
  cancel: "You can cancel from your account any time, with no fee and no notice period.",
} as const;

/**
 * K3-P1, without its "being built now" opener (PR #50, Brendan, 2026-10-18): the
 * product no longer calls itself coming soon. The plan-level rule stays.
 * Withdrawn in any T3 commit.
 */
export const PRICING_LINE = "Each plan opens for sale when its items work.";

/** 12.8 heading. */
export const WILL_NOT_HEADING = "What we will not do";
/** K3-N1 to K3-N3; `DOMAIN_IF_WE_REGISTER` follows them, imported. */
export const WILL_NOT_BEFORE_DOMAIN = [
  "We will not promise you a ranking or a number of calls.",
  "We will not say we work for Google. We are not a Google partner.",
  "We will not ask to own your Google profile.",
] as const;
/**
 * K3-N4 to K3-N7. N6 couples to the strip's "No sales call" cell and the
 * form's "We will not call you to sell you something.": nobody at The North places a sales call
 * while it renders. N7 couples to INV-27 and L10-gg6.
 */
export const WILL_NOT_AFTER_DOMAIN = [
  "We will not make up a fact about your business. No made-up reviews, awards or licenses.",
  "We will not show someone else's photo as your work, your crew or your shop.",
  "We will not call you to sell you something.",
  "We will not charge you to leave.",
] as const;

/** K3-Q1. The answer is followed by `DISCLOSURE_GBP`'s first sentence, derived in code. */
export const FAQ_GOOGLE = {
  q: "Do you work for Google?",
  a: "No. We are not a Google partner, and we can't promise you a spot on Google.",
} as const;
/** K3-Q2. Off the day it is false. */
export const FAQ_CALLS = {
  q: "Will this get me more calls?",
  a: "We can't promise that, and we won't guess. We have no customer results to show you yet.",
} as const;
/** K3-Q3. Renders only under `QA_EVERY_PAGE_CONFIRMED` (K3-D4's confirmation applies). */
export const FAQ_AI = {
  q: "Who writes the site? Is it AI?",
  a: "Yes. AI software writes it from what is public about your business. Every page is checked before you see it: plain words, short pages, and nothing made up.",
} as const;
/**
 * K3-Q8. `withAddress` only while a confirmed-read address renders on the
 * page; else V5-Q8, `checkFacts`, which replaced K3-Q8's short answer (docs/03
 * ruling ll1: the confirm step's report form is the channel K3-Q8 waited on).
 * "You don't have to touch it" is withdrawn in the commit that makes any
 * recurring owner act necessary to keep the site up, and never becomes "we
 * keep it up to date".
 */
export const FAQ_TIME = {
  q: "How much of my time does it take?",
  // Issue #139: plans are for sale and checkout waits on the confirm step, so neither answer says "When we open".
  withAddress:
    "You look at your site and tell us if a fact is wrong. We haven't timed that with a real owner yet, so we won't give you a number.",
  checkFacts:
    "You look at your site and check its facts before you pay. After that, we host it, and you don't have to touch it. We haven't timed the first part with a real owner yet, so we won't give you a number.",
} as const;
/** K3-Q9. */
export const FAQ_LOCATIONS = {
  q: "I have more than one location, or I run an agency. Can I use this?",
  a: "One plan covers one location today, and no plan covers more than one yet. Each business signs up for itself, from its own private link.",
} as const;
/** K3-Q10. Ships only with both page flags on. */
export const FAQ_TERMS = {
  q: "Can I read the terms first?",
  a: "Yes. The terms and the privacy page are linked at the bottom of this page.",
} as const;

/**
 * K3-F1 to K3-F4, form version T. Issue #26: the heading and button match the buttons that send people here.
 * Issue #53: once `START_FORM_LIVE` is on, the band links to /start under `FORM_START`.
 * Issue #476: its button reads `HERO_BUTTON_START`, like every other button to /start.
 */
export const FORM_WAITLIST = "Join the waitlist";
export const FORM_START = "Tell us about your business";
export const FORM_HEADING = START_FORM_LIVE ? FORM_START : FORM_WAITLIST;
export const FORM_BUTTON = START_FORM_LIVE ? HERO_BUTTON_START : FORM_WAITLIST;
/** Issue #131: the band's heading and button while live billing is on and the start form is not. */
export const FORM_SALE = "Request your site";

/** The band's heading and button for a render, keyed like `heroButton`. */
export function formHeading(billingLive: boolean, startFormLive: boolean = START_FORM_LIVE): string {
  if (startFormLive) return FORM_START;
  return billingLive ? FORM_SALE : FORM_WAITLIST;
}

/** The band's button for a render: the start link's label, else the same words as the heading. */
export function formButton(billingLive: boolean, startFormLive: boolean = START_FORM_LIVE): string {
  return startFormLive ? HERO_BUTTON_START : formHeading(billingLive, false);
}
export const FORM_FINE_PRINT = "Sending the form is free and needs no card. We will not call you to sell you something. Plans are month to month.";
export const FORM_SENT_HEADING = "Got it.";

/** K3-G1. May render now, with the footer's first line and the links. */
export const FOOTER_NOT_GOOGLE = "CustomerReady is not affiliated with Google.";

// ---------------------------------------------------------------------------
// Lines approved before sprint kk3 that the kk3 ruling keeps by reference, not
// by quotation: the 8.2 panel and the 8.3 strip "stay as shipped" (spec 12.1,
// ruled "12.1, page order: PASS"), "the page runs 8.5 step 1, approved. The
// next step is 8.5 step 2 verbatim" (12.6), and "Answers 4 to 6 are unchanged
// and approved" (12.10). `../page.test.ts` checks each against the spec's
// section 8 text and checks the ruling's reference sentence is still there.
// ---------------------------------------------------------------------------

/** 8.2 panel rows after the Domain row, which is `DOMAIN_IF_WE_REGISTER`. */
export const PANEL_SITE_ROW = "The pages and the writing. Every photo you send us stays yours.";
export const PANEL_PROFILE_ROW = "Stays yours. We never ask to own it.";

/** 8.3 strip cells after `PROOF_OWNERSHIP_CELL`. The price cell's figure is read from the tier. */
export const STRIP_CELLS = {
  noCall: { figure: "No sales call", caption: "You never have to talk to anyone." },
  cancel: { figure: "Cancel anytime", caption: "No notice period, no penalty." },
  priceCaption: "to start. No setup fee.",
} as const;

/**
 * 8.5 steps 1 and 2, re-cut in future tense (issue #26) while nothing was for
 * sale. Issue #139: plans are for sale and a plan is chosen only for a site
 * already built (checkout needs a claimed site and its confirmed facts), so
 * step 1's title drops "When we open". The 8.5 text returns only with version L of the form.
 * Issue #128: the bodies say we may publish the site before contact, as the
 * ADR-0034 outreach amendment does, with the approved notice's facts (not
 * reviewed by the business, noindex, take-down in 5 business days from when we
 * confirm the request, as the take-down page says).
 */
export const STEP_BUILD = {
  title: "We build your site first.",
  body: "We will put together a real site for your business and may publish it on a customerready.app address, before anyone talks to you.",
} as const;
export const STEP_LOOK = {
  title: "You look at the work.",
  body: "While your site is not published, your preview is at a private link. Only people with the link can see it. You can look at it before you pay, and nothing is charged. We may publish it on a customerready.app address before you pay. The site says you have not reviewed it, and search engines are told not to list it. If you ask us to take it down, we aim to do that within 5 business days of confirming the request is from your business. If you ask us to remove one photo, we replace it with a plain placeholder right away while we look into it.",
} as const;

/** 8.6 answers, now 12.10 answers 4 to 6. Answer 4 opens with `DOMAIN_IF_WE_REGISTER`. */
export const FAQ_DOMAIN = {
  q: "Who owns the domain?",
  rest: "You can check that at the registrar yourself. If you bring your own, it stays where it is. We never hold it. The site and the writing are yours too, and every photo you send us stays yours.",
} as const;
/** Answer 5: this line, then `EXPORT_PROFILE`, then `OFFER_EXPORT_SITE`, three paragraphs, never merged. */
export const FAQ_CANCEL = {
  q: "What if I cancel?",
  a: "Cancel from your account. No fee, no notice period. Your plan does not renew. If you have an unpaid bill when you cancel, we still charge your card for it. Your plan and your site stay up until the end of the period you already paid for, then your site comes down. There is no money-back guarantee.",
} as const;
/**
 * Answer 6: `before` + `RANKINGS_NOTHING_MOVES` + `after` as one paragraph.
 * `first` renders only in the listing band, so issue #26 dropped the answer's
 * orphaned opener ("A website is different: ").
 */
export const FAQ_RANKINGS = {
  q: "Will I lose my rankings if I switch to you?",
  first:
    "Your Google Business Profile keeps its reviews and its history when the manager changes, because the profile belongs to your business and not to whoever works on it. That is Google's rule.",
  before: "Moving a site can cost you search position, and anybody who promises you otherwise is guessing.",
  after: "If you are mid-term with someone else, the cheapest month to switch is usually the month your term ends.",
} as const;

// ---------------------------------------------------------------------------
// Landing v3 additions, docs/03 "Ruling 2026-09-29 (sprint kk4)", growth's
// docs/copy-funnel-spec.md section 13. Each line is quoted there as
// `Approved: "..."`, one constant each; `../page.test.ts` finds every one.
// Lines the ruling refuses are not here: 13.5 row 1 (accessibility, INV-16),
// 13.7's traceable-claim line, "Accounting" and "insurance" in 13.2.
// ---------------------------------------------------------------------------

/** 13.2, heading and lead. */
export const WHO_HEADING = "Who we build for";
/** V5-B1 (ll1), in place of the kk4 lead, which named a page order per trade. */
export const WHO_LEAD_V5 = "Each kind of business has its own must-haves.";
/**
 * 13.2 rows, in the order of `WHO_PACKS` in ./landing.tsx, the pack each
 * names. The second line of each is a
 * `requiredData` or required-section blocker in `runQaGate` (the ruling's
 * "Changed" notes say which words it had to lose). Issue #218: every trade a
 * row names is one `/start` accepts (`INTAKE_TRADES`), and `../page.test.ts`
 * holds them a subset of it. Concrete, collision, the showroom row and the
 * bookkeeping row came off because `/start` offers none of them.
 */
export const WHO_ROWS = [
  { kinds: "Plumbing, drains, emergency heating and cooling, locksmiths.", site: "The site has a section on when you answer calls. We don't build it without that." },
  { kinds: "Roofing, siding, windows, remodeling.", site: "The site shows your price ranges and your past jobs. We don't build it without them, or without your license where your state requires one." },
  { kinds: "Auto repair, marine service.", site: "The site covers your diagnostic fee, your warranty and your techs. We don't build it without them." }] as const;

/**
 * Issue #240, in place of #218's "Other trades: email" line: a fourth card
 * after the three example rows, for any business outside them. Its button
 * opens `/start`, whose "Other business" choice takes it for a manual review.
 * Like the hero button it follows `START_FORM_LIVE` (`HERO_BUTTON`,
 * `WAITLIST_HREF`): "Get your site started" to `/start` while the flag is on.
 */
export const WHO_ANY_KINDS = "Any other local business";
export const WHO_ANY_CTA = HERO_BUTTON;

/**
 * 13.3, the five designs, and 13.5 rows 2 and 3 are retired (sprint ll1,
 * Brendan: stop revealing the templates). Their lines are gone from src/ and
 * `../page.test.ts` holds them gone.
 */

/** 13.4. The imported lines (DISCLOSURE_GBP's first sentence, FAQ_RANKINGS.first and .before, RANKINGS_NOTHING_MOVES, K3-N1) are not retyped here. */
export const LISTING_HEADING = "Your Google listing and your website are two different things";
/** `noWork` until profile changes work on a real profile (`GBP_PROFILE_CHANGES_PROVEN`), then `onPlans`. */
export const LISTING_PROFILE = {
  label: "Your Google Business Profile.",
  noWork: "No plan includes work on your profile today.",
  onPlans: "On Growth and Command we update its phone, hours and website link when you approve.",
} as const;
export function listingProfileLine(profileChanges: boolean): string {
  return profileChanges ? LISTING_PROFILE.onPlans : LISTING_PROFILE.noWork;
}
export const LISTING_SITE = { label: "Your website.", build: "We build the site and host it." } as const;

/** 13.5. Row 1 refused (INV-16). Rows 2 and 3 retired with 13.3 (ll1). Row 5 stays off: it shipped off with the bookkeeping row, and turning it on is its own review. */
export const CHECKED_HEADING = "Checked before you see it";
/** Row 4, C2: off in any commit that adds an outside load. */
export const CHECKED_OFFHOST = "Files your site loads from another company's server.";
export const CHECKED_NOTE = "We measured these on a test site we built. We have no customer sites to measure yet.";

/** 13.6. Never adjacent to the ladder or the cards (8.4). Answers are imported constants. */
export const ASK_HEADING = "Questions to ask anyone selling you a website";
export const ASK_DOMAIN = "Who is the domain registered to?";
export const ASK_NOTICE = "How much notice do I give to cancel?";
export const ASK_WRITING = "If I leave, do I keep the writing, or a license to use it?";
/** Only on a page that shows the price. */
export const ASK_PRICE = { q: "Can I see the price without a sales call?", a: "Yes. It's on this page." } as const;

/** 13.7, merged into 13.5 (the spec allows it). The traceable-claim line is refused. */
export const TURNS_AWAY_HEADING = "What our check turns away";
export const TURNS_AWAY = ["A roofing site with no price ranges.", "An auto shop site built without the shop's diagnostic fee.", "A home page longer than we allow for that kind of business.", "Stock lines like “quality workmanship” and “years of experience.”"] as const;
export const TURNS_AWAY_CLOSE = "A site that fails any of these is not shown to you.";

/** Growth's alternative, true today, in K3-D4's place while `QA_EVERY_PAGE_CONFIRMED` is off. */
export const GET_CHECKED_HOME = "Your home page is checked for reading level and length before you see it.";

// ---------------------------------------------------------------------------
// Sprint kk10, docs/03 "Ruling 2026-09-30 (sprint kk10): the founder note, the
// footer entity lines, and the contact block". Each line is quoted there as
// `Approved: "..."`; `../page.test.ts` reads them from that section.
// ---------------------------------------------------------------------------

/**
 * 12.9, version A, the founder note. Heading, KK10-N1, then three imported
 * sentences (never retyped, see `founderNoteSentences` in ./landing.tsx),
 * then KK10-N2. Coupling: withdrawn the day Brendan no longer runs
 * CustomerReady. None of growth's "left out" lines joins without its own
 * conditions, reviewed by the office.
 */
export const FOUNDER_HEADING = "Who is behind it";
export const FOUNDER_INTRO = "I'm Brendan, and I run CustomerReady at The North Consulting.";
export const FOUNDER_SIGNATURE = "Brendan, The North Consulting";

/**
 * KK10-E1, the control-host footer's first line while no assumed-name filing
 * is recorded. True with or without the filing. It replaced "CustomerReady, a
 * product of The North." on this footer only; the pinned email bodies and
 * `AD_DISCLOSURE` keep that line, each a separate review.
 */
export const FOOTER_ENTITY_LINE = "CustomerReady is a service of The North Consulting LLC.";
export const OPERATOR_NAME = "The North Consulting LLC";
export const OPERATOR_ADDRESS_LINE_1 = "2222 West Grand River Avenue STE A";
export const OPERATOR_ADDRESS_LINE_2 = "Okemos, MI 48864";
export const OPERATOR_PHONE = "734-987-6199";
export const OPERATOR_PHONE_HREF = "tel:+17349876199";
export const OPERATOR_EMAIL = "support@customerready.app";

/**
 * KK10-E2 and growth's first line that replaces E1 beside it, both only under
 * `ASSUMED_NAME_FILING_RECORDED`. `FOOTER_SERVICE_LINE` never renders without
 * `FOOTER_DBA_LINE`, because without the suffix beside it the brand sentence
 * identifies nobody at law.
 */
export const FOOTER_DBA_LINE = "The North Consulting LLC, doing business as CustomerReady";
export const FOOTER_SERVICE_LINE = "CustomerReady is a service of The North Consulting.";

// ---------------------------------------------------------------------------
// Landing v5, docs/03 "Ruling 2026-10-01 (sprint ll1)", growth's
// docs/copy-funnel-spec.md section 14 as re-cut there. Each line is quoted in
// the ruling as `Approved: "..."`, one constant each, never retyped, and
// `../page.test.ts` finds every one. Refused and not added: V5-H2, V5-W6,
// V5-P1b, V5-A1, V5-Q11. The word "lead" never appears in customer copy.
// ---------------------------------------------------------------------------

/** V5-H1, headline B. Renders only under `LEADS_REACH_OWNER`, in `HERO_HEADLINE`'s place. */
export const HERO_HEADLINE_LEADS = "We build and host your website. Quote requests from it go to your email.";

/** 14.4, V5-P1 and V5-P2. */
export const PHONE_HEADING = "What your site does on a customer's phone";
export const PHONE_LEAD = "Here is what a customer finds when they open your site on a phone.";
/** V5-P3 under `PHONE_EVERY_PAGE_CONFIRMED`; V5-P3b, its fallback, now. */
export const PHONE_CALL_FOLLOWS = "When they scroll, a Call button follows them down the page.";
export const PHONE_CALL_FOLLOWS_IF_ANY = "If you have a phone number, a Call button follows them down the page when they scroll.";
/** V5-P4. Rests on `acceptsTexts === true`, an owner-confirmed fact (KK6-M1). */
export const PHONE_TEXT = "If your number takes texts, a Text button sits beside it.";
/**
 * V5-P5, the speed row's caption, under C1 exactly as before (`./landing-proof`).
 * Issue #404: the figure is a range (97 to 100) of medians, one per design the
 * test site was built in (`LANDING_PROOF_RUN.speed`), so the caption says five
 * designs. "The middle of three runs" alone read as one number. It keeps "one
 * test site we built" so it agrees with `CHECKED_NOTE` under it.
 */
export const PHONE_SPEED = "Phone speed score out of 100 for one test site we built in five designs, the middle of three runs each.";
/**
 * V5-P6 and V5-P7, under `LEADS_REACH_OWNER`. P6's fields must stay ADR-0028's
 * required name and phone with the request field offered; a change re-cuts it.
 */
export const PHONE_QUOTE_FORM = "A short quote form on your site asks for their name and number, and what they need.";
export const REQUESTS_TO_EMAIL = "Requests go to your email.";
/** V5-P8 and V5-P9, under `LEAD_COUNT_LIVE` and `LEADS_REACH_OWNER`. P9 is withdrawn in the commit that counts calls. */
export const REQUESTS_WEEKLY = "Your account shows how many requests came in each week.";
export const REQUESTS_NOT_CALLS = "It counts form requests, not phone calls.";

/**
 * V5-S1, the sample gallery's intro, under `SAMPLES_GALLERY_APPROVED`. K3-S1's
 * couplings carry over: sentence two while any sample's words came from
 * outside the production channel, sentence three while no check is skipped
 * for `sample: true`. Not rendered on the landing while FX2 holds the sample
 * row out.
 */
export const SAMPLES_INTRO_V5 =
  "Every business below is made up. The words were written for this gallery. Each site passed the same checks a site must pass before its owner sees it. Tap one to look around.";

/**
 * V5-W1 to V5-W3, step 3, while `FACT_CONFIRM_STEP_ENABLED` is true; off in any
 * commit that turns it off.
 */
export const STEP_CHECK = {
  title: "You check the facts.",
  // Issue #139: the confirm step gates checkout today, so the line is present tense.
  before: "Before you pay, you check each fact your site is built from.",
  wrong: "If one is wrong, pick it and send us a note.",
} as const;
/** V5-W4, its own constant, never sliced from the account page's held line, so a change there cannot reach the landing. */
export const STEP_CHECK_HELD = "You can't buy a plan while that report is open.";
/** V5-W5, the last step's title under `LEADS_REACH_OWNER`. */
export const STEP_LIVE_TITLE = "It goes live, and requests come to you.";

/** V5-D1, under `LEADS_REACH_OWNER`. Joins Foundation's ship line only in the commit that ships the form. */
export const GET_QUOTE_FORM = "A quote form on your site sends requests to your email.";

/** V5-N1, under `LEAD_CAPTURE_LIVE`, and only with ADR-0028 LF7's fence and its proof. */
export const WILL_NOT_SELL_REQUESTS = "We will not sell your quote requests or share them with another business.";

/**
 * V5-Q2, after K3-Q2's answer, which stays word for word, under
 * `LEAD_COUNT_LIVE` and `LEADS_REACH_OWNER`.
 */
export const FAQ_CALLS_COUNT = "Your account shows how many quote requests your site gets each week. You can judge it by that.";

// ---------------------------------------------------------------------------
// Landing v6, docs/03 "Ruling 2026-10-01 (sprint mm1): landing v6", growth's
// docs/copy-funnel-spec.md section 15 as re-cut there (MM1-F4, MM1-F5). Each
// line is quoted in the ruling as `Approved: "..."` (or `Approved, under ...`),
// one constant each, never retyped; `../page.test.ts` finds every one. Only
// V6-C1 and V6-L1 render today.
// ---------------------------------------------------------------------------

/**
 * V6-C1, the phone band's first column label. Renders now, and only with
 * V5-P3 or P3b and V5-P4 directly under it, since they carry the conditions.
 * Withdrawn in any commit that removes V5-P4.
 */
export const PHONE_BUTTONS_LABEL = "Call and Text buttons";

/** V6-C2, the phone band's form column label, under `LEADS_REACH_OWNER`. */
export const QUOTE_FORM_LABEL = "The quote form";

/** V6-R0, band 9's heading, under `LEADS_REACH_OWNER`, as is every step below. */
export const REQUESTS_HEADING = "What happens when someone sends a request";

/**
 * V6-R1 to V6-R9, band 9's five steps. Step 3's title is V5-P7
 * (`REQUESTS_TO_EMAIL`), imported, not repeated here.
 * - R3 rests on LC-S2 and is re-cut in any commit that changes LC-S2.
 * - R4 rests on LC-S3 and its phone condition.
 * - R5 is withdrawn if `fields.ts` stops refusing a malformed email or
 *   `requesterReplyTo` stops setting Reply-To from it.
 * - R7 rests on the ll4 owner list.
 * - R9, re-cut (MM1-F4): withdrawn in any commit that sends a requester
 *   anything other than a reply to their own message to us.
 */
export const REQUEST_STEPS = {
  fill: "They fill in the form.",
  see: {
    title: "They see where it went.",
    landed: "The page they land on says their request is on its way to you.",
    urgent: "If you have a phone number, that page shows it too, for anything urgent.",
  },
  reply: "If they gave an email address, you can reply from your inbox.",
  account: {
    title: "It waits in your account.",
    list: "Your account lists your requests. You can delete one, or download them all as a CSV file.",
  },
  you: {
    title: "You reply.",
    never: "We never call, text or email the person who asked, unless they write to us first.",
  },
} as const;

/**
 * V6-O1 and V6-O2, re-cut (MM1-F5): the ownership band's fourth row, under
 * `LEADS_REACH_OWNER` and `TERMS_PAGE_APPROVED`. Rests on T1 and the CSV
 * download; the role split in the terms is the reason for the terms flag.
 */
export const OWN_REQUESTS_ROW = {
  label: "Quote requests",
  text: "You collect them. We store them and send them to you, and your account lets you download them all.",
} as const;

/**
 * V6-L1, the listing band's eyebrow. It sits only over the 13.4 listing
 * band. If that band's content changes, the eyebrow goes back to the office.
 */
export const LISTING_EYEBROW = "If you already have a website";
