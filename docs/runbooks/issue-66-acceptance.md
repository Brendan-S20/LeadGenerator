# Issue #66 acceptance: U2/U7 proof send, Growth gallery run, Foundation check

Who runs this: Brendan or Helm, by hand. No agent runs any step here. Every step that sends mail
or touches production is a person's act.

What it closes on #66 (Product, comment 6808794550):

1. U2 and U7: one really delivered photo-link email whose Reply-To is the watched inbox
   (`support@customerready.app`), with its headers posted. Then a separate PR flips
   `u2WatchedReplyTo` and `u7RecommendedLinkEmail` in `src/app/_lib/photos/copy.ts`, citing them
   (the flip drafted in #202 was reverted there to wait for this).
2. The signed-in Growth acceptance run: 2 before/after pairs from a phone, both on the site with
   captions and alt text, 1 removed and gone on the next request.
3. A live Foundation check: no multi-pair gallery on a Foundation site.

Do (a) first. (b) and (c) need the flip deployed, or a test tenant (below), which works before it.

---

## Before you start: the test tenant

The proof command refuses any tenant whose slug does not start with `cr-test-`
(`src/app/_lib/photos/proof.ts`). No real business is named that way.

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

## (a) The proof send: Gmail and Outlook

Order: #204 (Resend, and the From display name "CustomerReady") is on main and merged into this
branch. The proof sends through SMTP only: it refuses unless `TRANSACTIONAL_EMAIL_PROVIDER` is
unset, blank or `smtp`, the sender production uses today. If production has moved to Resend by the
time you run this, stop: an SMTP proof does not prove the Resend path, and that needs its own proof.

Run on your own machine, from the repo at the PR's head, with the production values in
`.env.local` (never paste them anywhere, never commit them). The command reads `DATA_BACKEND`,
the `NORTHLIGHT_SMTP_*` values and `NORTHLIGHT_REPLY_TO`, which must be
`support@customerready.app`.

```
npx tsx --env-file=.env.local scripts/photo-link.ts cr-test-roofing --send-proof --to <your-gmail-address>
npx tsx --env-file=.env.local scripts/photo-link.ts cr-test-roofing --send-proof --to <your-outlook-address>
```

What it does: mints one photo link for the test tenant (a second run supersedes the first) and
sends ONE email, spec 9.7's recommended text, through the live SMTP sender only. It never uses the
outbox fake. It prints the Message-ID and the From, To, Reply-To and Subject it sent. It never
prints the link, the SMTP host or the password.

It refuses, and mints nothing, when: the slug does not start with `cr-test-`;
`TRANSACTIONAL_EMAIL_PROVIDER` selects anything but SMTP; any
`NORTHLIGHT_SMTP_*` value is missing or malformed; `NORTHLIGHT_REPLY_TO` is missing or is not one
plain address; `--to` is not one plain address. Exit 0 means the host accepted the message.

Then, in each inbox:

1. Find the email, subject "Photos for your site", from "CustomerReady". If it landed
   in spam or junk, say so in the post; it still counts as delivered, and it is a finding.
2. Gmail: open it, the three-dot menu, **Show original**. Outlook on the web: the three-dot menu,
   **View**, **View message source**.
3. Press **Reply** and check the To line of the reply reads `support@customerready.app`. Do not
   send the reply unless you also want to prove the inbox is watched: if you do, send it, and
   check it arrived in the support inbox.

Screenshot, at phone width (390) and desktop (1280) where the client allows it:

- the email as received, with the link blurred or cropped;
- the reply window showing `support@customerready.app` in To;
- the raw source's header block.

Post on issue #66, one comment:

- the command output for each send (it holds no secret and no link);
- from each raw source, these headers copied verbatim: `Message-ID`, `Date`, `From`, `To`,
  `Reply-To`, `Subject`, plus `Authentication-Results` (SPF, DKIM, DMARC);
- the screenshots;
- the line "U2/U7 delivered evidence for PR <number>, head <sha>".

The Message-ID printed by the command must equal the one in the raw source. If they differ, stop
and say so on the issue: the flip does not merge.

When done: `npx tsx --env-file=.env.local scripts/photo-link.ts cr-test-roofing --revoke`, unless
you will use the Gmail link for (b) today.

---

## (b) Signed-in Growth acceptance run, production

Needs the Growth test tenant. Use the link from the Gmail proof email in (a); it is live for 14
days, until "I'm done", or until a newer link or a revoke.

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

## After all three

- Product reads the three posts and comments on the PR.
- The U2/U7 flip is its own PR, opened only after (a) is posted and Product has read it. #202's
  reverted flip commit (`aa90c69`) shows the change and its before and after shots.
- Legal sign-off on the Terms item listed in the PR body happens before the flip merges.
