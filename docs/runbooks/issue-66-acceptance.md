# Issue #66 acceptance: Growth gallery run and Foundation check

Who runs this: Brendan or Helm, by hand. No agent runs any step here. Every step that sends mail
or touches production is a person's act.

What it closes on #66 (Product, comment 6808794550):

1. U2 and U7: one really delivered photo-link email whose Reply-To is the watched inbox
   (`support@customerready.app`), with its headers posted. Not part of #202 (see (a)). A separate
   PR flips `u2WatchedReplyTo` and `u7RecommendedLinkEmail` in `src/app/_lib/photos/copy.ts`,
   citing that evidence (the flip drafted in #202 was reverted there).
2. The signed-in Growth acceptance run: 2 before/after pairs from a phone, both on the site with
   captions and alt text, 1 removed and gone on the next request.
3. A live Foundation check: no multi-pair gallery on a Foundation site.

(b) and (c) run on a test tenant (below), before or after the flip.

---

## Before you start: the test tenant

Use a tenant whose slug starts with `cr-test-`, so no one mistakes it for a customer. No real
business is named that way.

1. On `customerready.app`, send the start form as a business named **CR Test Roofing**, trade
   roofing (its pack, `trades_replacement`, takes before and after pairs; a pack that takes no
   pairs shows no gallery). Use a phone number and address you control.
2. In `/ops/intake`, press Create prospect on that request. In `/ops/prospects`, check the slug is
   `cr-test-roofing` (or another that starts with `cr-test-`). If the address taken from the name
   is different, use the CLI import with a slug you choose.
3. Generate the site, then claim it with a test owner email you control (not a customer's), and
   put it on **Growth** the same way the #62 test accounts were set up (`docs/12-go-live.md`, 5a and
   10a). For (c), make a second one, **CR Test Foundation**, on Foundation.
4. Never use a Detroit Doo Disposal record, a sample slug, or a real customer for any step here.

---

## (a) The delivered-email evidence: not in this PR

Brendan, 2026-11-12 9:00 AM ET: "CR #202: no proof email, drop the commit". So #202 carries no send
path and no step here sends a proof email. What #202 proves is mechanical: `src/app/_lib/photos/proof.test.ts`
runs the photo-link email through the live SMTP adapter with nodemailer's composer and no socket,
and checks the raw From, To, Reply-To (the watched inbox) and Subject.

The delivered-email evidence U2 and U7 still need (a real photo-link email whose Reply-To is
`support@customerready.app`, with its raw headers posted on #66) needs its own Brendan card: how it
is sent, to which inboxes, through which sender. Nothing in this runbook authorizes a send.

---

## (b) Signed-in Growth acceptance run, production

Needs the Growth test tenant and a photo link in the test owner's inbox. Until the flip, the mint
refuses a real owner on the database, so the link comes from
`npx tsx --env-file=.env.local scripts/photo-link.ts cr-test-roofing --not-a-real-owner`, which
emails it to the claimed test account's own address. Issue #219 adds the same send to the console:
`/ops/uploads/link?slug=cr-test-roofing`, signed in as a named operator, tick the test-tenant
statement and press Send photo link. It runs server-side, needs no CLI or local secrets, shows
From, To, Reply-To, Subject and Message-ID afterward (never the link), and has Revoke. Either way
it is a real send: run it only with Brendan's go for this run. The link is live for 14 days, until "I'm done", or until a newer link
or a revoke (`--revoke` when the run is done).

1. On a phone, open the link from the email. Agree to the consent. Upload **4 photos** into the before
   and after rows: two jobs, one before and one after each. Use photos you took yourself of something you own; no person's
   face, no house number, no customer. Press I'm done.
2. In `/ops/uploads`, open `cr-test-roofing` and approve the 4 photos with your name as operator.
   The CLI does the same:
   `npx tsx --env-file=.env.local scripts/photo-link.ts cr-test-roofing --approve <id> <id> <id> <id> --operator "First Last"`.
3. On the phone, sign in at `customerready.app/account` as the test owner. In the gallery
   section, add pair 1 (before, after, a caption such as "Tear-off and new roof in Okemos"), then
   pair 2 with its own caption.
4. Open the tenant's site on the phone. Both pairs show in the gallery band, each with its caption.
5. Check the alt text: on a desktop, open the site, right click each gallery photo, Inspect, and
   read `alt`. Each reads from that pair's caption.
6. Back on `/account`, press **Take off site** on pair 1.
7. Reload the site. Pair 1 is gone, pair 2 is still there with its caption.
8. Check the owner's inbox: no stray email. Check `/ops/gallery` shows one pair for the tenant.

Screenshot at 390 (the phone) and 1280 (desktop):

- `/account` gallery with two pairs;
- the site's gallery band with both pairs and captions;
- the Inspect panel showing each `alt`;
- `/account` after Take off site;
- the site after reload, with one pair.

Post on #66: the screenshots, the tenant slug, the time of each step, and "Growth acceptance run:
PASS" or the step that failed.

---

## (c) Live Foundation check

On the **CR Test Foundation** tenant (or any live Foundation site, read only):

1. Open the site at 390 and 1280.
2. The page shows no multi-pair gallery band: at most the one pair an operator's promote placed,
   as before #116. `/account` for a Foundation owner shows no gallery section to add pairs.

Screenshot the site's photo area at both widths, and `/account` for the Foundation owner. Post on
#66: "Foundation check: PASS, no multi-pair gallery" with the screenshots.

---

## After (b) and (c)

- Product reads the posts and comments on the PR.
- The U2/U7 flip is its own PR, opened only after the delivered-email evidence in (a) exists on
  its own Brendan card and is posted on #66, and Product has read it. #202's
  reverted flip commit (`aa90c69`) shows the change and its before and after shots.
- Legal sign-off on the Terms item listed in the PR body happens before the flip merges.
