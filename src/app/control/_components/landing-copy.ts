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
 * Coupling: this comes off in the commit that makes a paid site public, with
 * the ladder line. The retired sentence returns then only if carrying old
 * addresses and writing redirects are built, reviewed by compliance.
 */
export const RANKINGS_NOTHING_MOVES =
  "Today, signing up moves nothing. We don't change anything on your current site, and the site we build for you stays at a private link.";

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
 */
export const INTEREST_BEFORE_SUBMIT =
  "Leave your business and your email. We're not building sites from this form yet. When we are, we'll email you once.";

export const INTEREST_AFTER_SUBMIT =
  "Thanks, we saved your request. Nothing is on its way yet. When we can build your site, we'll email you once.";

// ---------------------------------------------------------------------------
// Landing v2, docs/03-compliance.md "Ruling 2026-09-29 (sprint kk3): landing
// v2 copy, docs/copy-funnel-spec.md section 12". Every string below is quoted
// there as `Approved: "..."`, one constant each, imported by the page and
// never retyped. `../page.test.ts` finds each one in the ruling, whitespace
// collapsed, and fails any rendered sentence that is not in the approved set.
// The conditions that decide which of a pair renders live in
// `./landing-conditions.ts`, never here.
// ---------------------------------------------------------------------------

/** K3-H1. A of the two approved eyebrows: it names the reader, not us. No other line says we are local. */
export const HERO_EYEBROW = "For contractors and local shops in Metro Detroit";

/**
 * K3-H2. True because the claim admits only the site's own share token
 * (security H1). Withdrawn in the commit that opens any path to checkout
 * without a built preview.
 */
export const HERO_HEADLINE = "See your finished website before you pay for it.";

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

/** K3-H5, the interim button. "See Yours First" returns only with version L of the form. */
export const HERO_BUTTON = "Ask for Yours";

/** 12.5, heading approved as drafted. */
export const WHAT_YOU_GET_HEADING = "What you get the day you pay";

/** K3-D1. */
export const GET_WEBSITE =
  "A website written from what is public about your business, and you can see all of it before you pay. No made-up reviews, awards or licenses.";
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
  body: "Pick a plan. You enter your card on Stripe's checkout page. Nothing is charged until you confirm there.",
} as const;
/** K3-W2, test mode. */
export const STEP_PAY_TEST = {
  title: "You pick a plan.",
  body: "Billing is in test mode today. No card is charged.",
} as const;
/**
 * K3-W3. Title, then the private link sentence, then
 * `FOUNDATION_PHOTO_SENTENCE` imported (not here), then the cancel sentence,
 * which rests on L10-gg6. The timing sentence waits on Brendan.
 */
export const STEP_AFTER = {
  title: "After you pay.",
  stays: "Today, your site stays at the private link.",
  cancel: "You can cancel from your account any time, with no fee and no notice period.",
} as const;

/** K3-P1. Withdrawn in any T3 commit. */
export const PRICING_LINE =
  "Today all three plans include the same thing. Each card also says what is coming to it and not included yet.";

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
 * form's "Nobody will call you": nobody at The North places a sales call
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
/** K3-Q8. `withAddress` only while a confirmed-read address renders on the page; else `withoutAddress`. */
export const FAQ_TIME = {
  q: "How much of my time does it take?",
  withAddress:
    "You look at your site, and you tell us if a fact is wrong. We haven't timed that with a real owner yet, so we won't give you a number.",
  withoutAddress: "You look at your site. We haven't timed that with a real owner yet, so we won't give you a number.",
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

/** K3-F1 to K3-F4, form version T. */
export const FORM_HEADING = "Want to see yours?";
export const FORM_BUTTON = "Save My Request";
export const FORM_FINE_PRINT = "Nobody will call you. No card, no contract.";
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

/** 8.5 steps 1 and 2. */
export const STEP_BUILD = {
  title: "We build it first.",
  body: "We put together a real site for your business, before anyone talks to you.",
} as const;
export const STEP_LOOK = {
  title: "You look at the work.",
  body: "You get a private link. Nothing about it is public, nothing is charged. You are judging a finished site, not a proposal and not a promise about one.",
} as const;

/** 8.6 answers, now 12.10 answers 4 to 6. Answer 4 opens with `DOMAIN_IF_WE_REGISTER`. */
export const FAQ_DOMAIN = {
  q: "Who owns the domain?",
  rest: "You can check that at the registrar yourself. If you bring your own, it stays where it is. We never hold it. The site and the writing are yours too, and every photo you send us stays yours.",
} as const;
/** Answer 5: this line, then `EXPORT_PROFILE`, then `OFFER_EXPORT_SITE`, three paragraphs, never merged. */
export const FAQ_CANCEL = {
  q: "What if I cancel?",
  a: "Cancel from your account. No fee, no notice period.",
} as const;
/** Answer 6: `first`, then `before` + `RANKINGS_NOTHING_MOVES` + `after` as one paragraph. */
export const FAQ_RANKINGS = {
  q: "Will I lose my rankings if I switch to you?",
  first:
    "Your Google Business Profile keeps its reviews and its history when the manager changes, because the profile belongs to your business and not to whoever works on it. That is Google's rule.",
  before:
    "A website is different: moving a site can cost you search position, and anybody who promises you otherwise is guessing.",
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
export const WHO_LEAD = "Each kind of business gets its own page order and its own must-haves.";
/**
 * 13.2 rows, in the order of `WHO_PACKS` in ./landing.tsx, the pack each
 * names. The second line of each is a
 * `requiredData` or required-section blocker in `runQaGate` (the ruling's
 * "Changed" notes say which words it had to lose). Bookkeeping ships because
 * the counsel hold covers law only; PB1 (claim and checkout refuse law,
 * insurance and financial advice before `BILLING_LIVE_ENABLED`) is platform's.
 */
export const WHO_ROWS = [
  { kinds: "Plumbing, drains, emergency heating and cooling, locksmiths.", site: "The site has a section on when you answer calls. We don't build it without that." },
  { kinds: "Roofing, siding, windows, concrete, remodeling.", site: "The site shows your price ranges and your past jobs. We don't build it without them, or without your license." },
  { kinds: "Auto repair, collision, marine service.", site: "The site covers your diagnostic fee, your warranty and your techs. We don't build it without them." },
  { kinds: "Flooring, furniture, kitchen and bath, lighting.", site: "The site shows your hours and the brands you carry." },
  { kinds: "Bookkeeping.", site: "The site names who does the work and posts your fees." },
] as const;

/** 13.3, heading. */
export const DESIGNS_HEADING = "Five designs, made by hand";
/**
 * 13.3 lead. The count is ADR-0010's accents x motifs x rhythms, computed
 * from the option sets by the caller, never typed: when the sets change the
 * sentence changes and the pin test fails until it is ruled.
 */
export function designsLead(versionsPerDesign: number): string {
  return "The software picks the design that fits your trade. It does not make up colors or layouts. Each design comes in " + String(versionsPerDesign) + " versions.";
}
/** 13.3 captions, one per theme. Harbor's names offices only while the bookkeeping row renders. */
export const DESIGN_CAPTIONS = {
  ironwood: "A dark page with heavy capitals. For roofing, concrete, auto and marine.",
  harbor: "A warm white page with serif headings. For showrooms and offices.",
  foundry: "A white page with rounded cards. It fits almost any business.",
  heritage: "Warm paper and a centered crest. For family businesses with a long history.",
  dispatch: "Tight type and price tables. For call-out trades, where your hours decide the call.",
} as const;
export const HARBOR_CAPTION_NO_OFFICES = "A warm white page with serif headings. For showrooms.";

/** 13.4. The imported lines (DISCLOSURE_GBP's first sentence, FAQ_RANKINGS.first and .before, RANKINGS_NOTHING_MOVES, K3-N1) are not retyped here. */
export const LISTING_HEADING = "Your Google listing and your website are two different things";
/** Comes off in the commit that ships profile work. */
export const LISTING_PROFILE = { label: "Your Google Business Profile.", noWork: "No plan includes work on your profile today." } as const;
export const LISTING_SITE = { label: "Your website.", build: "We build the site and host it." } as const;

/** 13.5. Row 1 refused (INV-16). Row 5 is off while the bookkeeping row ships. */
export const CHECKED_HEADING = "Checked before you see it";
/** Row 2, C1: prints only from a fresh run on the shipping build (`./landing-proof`). */
export const CHECKED_SPEED = "Phone speed score, middle of three runs, for each design.";
/** Row 3, computed from `everyPresentation` and `checkPresentation`. */
export const CHECKED_CONTRAST = "Versions of our designs that pass the AA contrast test for readable text.";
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
 * K3-H2 "as a statement", the note's second sentence, derived from the
 * headline so the two cannot drift: "See your ..." reads "You see your ...".
 * It carries K3-H2's coupling: withdrawn in the commit that opens any path to
 * checkout without a built preview.
 */
export function asStatement(headline: string): string {
  return `You ${headline.charAt(0).toLowerCase()}${headline.slice(1)}`;
}

/**
 * KK10-E1, the control-host footer's first line while no assumed-name filing
 * is recorded. True with or without the filing. It replaced "CustomerReady, a
 * product of The North." on this footer only; the pinned email bodies and
 * `AD_DISCLOSURE` keep that line, each a separate review.
 */
export const FOOTER_ENTITY_LINE = "CustomerReady is a service of The North Consulting LLC.";

/**
 * KK10-E2 and growth's first line that replaces E1 beside it, both only under
 * `ASSUMED_NAME_FILING_RECORDED`. `FOOTER_SERVICE_LINE` never renders without
 * `FOOTER_DBA_LINE`, because without the suffix beside it the brand sentence
 * identifies nobody at law.
 */
export const FOOTER_DBA_LINE = "The North Consulting LLC, doing business as CustomerReady";
export const FOOTER_SERVICE_LINE = "CustomerReady is a service of The North Consulting.";
