# ADR-0066: The subscriber portal is tabs on one address, and its TEST subscribers sign in through a local-only route

- Status: **Proposed** 2026-11-16, pending Brendan's legal and visual cards on the PR.
- Date: 2026-11-16
- Related: issue #172 (Redesign 5 of 5), parent #167, issue #168 (the status model), ADR-0057 (six
  destinations), ADR-0065 (the business record is tabs on one address), ADR-0017 (files backend).
- Numbering: 0066 is the next ADR number free on origin/main at c1fd1d1.

## Context

Issue #172 asks for a signed-in portal at /account with six tabs (Overview, My site, Requests,
Photos, Plan & domain, Help). /account already existed as one long page with about thirty server
actions, every one of which redirects to `/account?<code>` and relies on the page to draw the line
for that code. The issue also needs screenshots of every tab for a TEST subscriber with items
pending and one with nothing pending, taken locally under `next dev`.

## Decision

1. **A tab is a query value on /account (`?tab=site`), not a route.** No server action moves. With
   no `tab`, `tabFor` (`src/app/control/account/portal/tabs.ts`) picks the tab whose section draws
   the returned code, so "Request received." lands on Requests and a domain line on Plan & domain.
   `AccountView` takes the tab and draws only that tab's sections; with no tab it draws everything,
   as before, which is what the older view tests render.
2. **Overview's "Is my site live?" reads the phase 1 site dimension.** `ownerSiteStatusOf` in
   `src/app/_lib/status/model.ts` says one `SiteVisibility` plus the pages approval in owner words
   ("Paid site live", "Awaiting your review"). The portal never makes up a status of its own.
3. **Unavailable features do not appear.** The offer banner is not read or drawn by the portal,
   because public pricing says it is in no plan today. The before and after gallery is in Growth and
   Command since PR #234, so it is drawn on Photos behind its own gates (`ownerGalleryView`); the
   Product GATE on PR #247 corrected the first cut, which had dropped it. Every
   flagged section (call tracking, texting, review requests and replies, the directory, the Business
   Profile manager, the shop) stays behind its own flag, on the tab it belongs to.
4. **TEST subscribers sign in through `/account/fixture-sign-in?as=pending|clear`, local only.** The
   route answers 404 unless NODE_ENV is development, DATA_BACKEND is `files` by name, and no hosted
   database, Stripe or Vercel variable is present (`fixtureSignInAllowed`). It signs in only as two
   fixed fixture slugs seeded by `npm run portal:fixtures`, buys their TEST plan through the local
   fake checkout, and never mints or opens a magic link. A third fixture, `as=gallery`, is a Growth
   TEST subscriber with six approved synthetic job photos and two pairs; it also needs
   `NORTHLIGHT_OWNER_BYTES=memory`, the local in-memory owner photo store.

## Consequences

- A new section on /account must be placed on a tab in `page.tsx`, and a new return code needs an
  entry in `tabFor`, or its line draws on Overview where nothing shows it.
- The export lines speak only to an owner who pays or has paid (`exportOfferedFor`), as before the
  portal; widening them to unpaid claimed owners is Brendan's legal call. Paused stays out of
  Overview's plan line until #251 settles the pause rule (`planStateLineFor`).
- Removing the fixture route's gate, or widening it to any slug, would turn it into a sign-in
  bypass. `portal-fixtures.test.ts` pins the gate and the 404 under vitest.
- The export is still a request by email: there is no self-serve export flow. When one ships, Help's
  export card and the Overview link move to it.
