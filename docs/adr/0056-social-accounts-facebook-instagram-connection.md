# ADR-0056: Social accounts, the Facebook Page and Instagram connection, built dark

- Status: **Proposed** 2026-11-11, pending Brendan on the PR (labels approval: migration, approval:
  legal, approval: visual, needs-brendan). Migration 0058 is NOT APPLIED. `SOCIAL_POSTING_LIVE` is
  unset (false). `GBP_ENABLED` is false.
- Date: 2026-11-11
- Related: issue #179 (Social 6 of 8), parent #173, issue #64 and ADR-0045 (the Business Profile
  connection and the posts endpoint), ADR-0005 (provider adapters), ADR-0051 (the service-role-only
  connected-account pattern), migration 0046 (the token form), INV-1, INV-5, INV-14.
- Numbering: 0056 is the next ADR number free on origin/main and across the open PRs (#157 holds
  0052, #183 holds 0053, #184 holds 0054). Migration 0058: 0056 is #183's and 0057 is reserved for
  another session.

## Context
A business cannot connect its social accounts, so nothing can be posted for it. Brendan decided on
Nov 10 2026 at 2:31 PM ET, relayed by Helm, in his words: "Yes, start Meta verification now". The
CustomerReady Meta app exists (App ID 1681049443552293, unpublished, test mode, under The North
Consulting's verified business portfolio). On Nov 10 the app's Tech Provider registration, its
privacy and Terms URLs, its app domain (customerready.app) and its contact email
(support@customerready.app) were already done; App Review is Brendan's step once the connect flow
works in test mode. Google's side: Business Profile API access is approved
for Cloud project 4023184502 (recorded in ADR-0045's follow-up note), and `createPost` existed as a
text-only call nothing used.

## Decision
1. **Facebook Login for Business, five permissions, nothing else.** The login dialog asks for
   `pages_show_list` (lists the owner's Pages; standard access, no review), `pages_manage_posts`,
   `pages_read_engagement`, `instagram_basic` and `instagram_content_publish`. When
   `META_LOGIN_CONFIG_ID` names a Login for Business configuration the dialog is called with
   `config_id` and no `scope`, as Meta's reference asks; without one it is called with `scope`, which
   is how a test user on the unpublished app grants them. A grant missing any of the five is refused
   (`permissions_missing`) before a Page is read.
2. **The adapter is `src/lib/providers/meta/`, plain `fetch`, no SDK** (ADR-0005). Code exchange,
   long-lived user token (`fb_exchange_token`), `GET /me/permissions`, `GET /me/accounts` with
   `instagram_business_account{id,username}`, and a Page-token check (`GET /{page-id}?fields=id`).
   Tokens travel in the Authorization header except on the code exchange, which Meta documents with
   query parameters. Every 2xx body is parsed with zod; an unexpected shape is `bad_response`, never
   a partial result. Graph error codes 190, 102, 10 and 200 to 299 map to `unauthorized`, the
   reconnect signal. No token, code, secret or Meta text reaches an error message. Graph API
   version v21.0, a constant.
3. **The user token is used in memory and dropped. Only a Page token is stored,** sealed with the
   AES-256-GCM cipher and stored form of `gbp/token-crypto.ts` under its own key,
   `SOCIAL_TOKEN_ENCRYPTION_KEY` (Vercel only). The store's row shape has no token field; the
   ciphertext is reachable only through `pageTokenCiphertext`, opened only inside
   `src/app/_lib/social/connect.ts` for a call to Meta. `owner-token-guard.test.ts` still forbids the
   token helpers in `src/app`; the Meta adapter wraps them under its own names.
4. **One Page per tenant, one tenant per Page.** Migration 0058 adds `social_connections` (one live
   row per tenant, one live row per Page across every tenant, both partial unique indexes) and
   `social_connect_choices`. Service role only: RLS on with no policy, every client grant revoked,
   the 0046 and 0055 pattern. An owner who manages several Pages is offered them for ten minutes,
   each with its own sealed token, so the chooser round trip never puts a token in a cookie or a
   URL; choosing one deletes the list. A Page another tenant holds live is refused (`page_taken`)
   before any write.
5. **The Instagram professional account linked to the chosen Page connects with it.** No separate
   Instagram login; a Page with none linked connects alone and the page says how to link one.
6. **Four states on `/account/social`:** `not_connected`, `connected`, `reconnect_needed`,
   `disconnected`. The page re-checks a stored token at most once an hour (`checkPageToken`); an
   `unauthorized` answer marks the row with a reason (`token_invalid`, `page_gone`; `permission_lost`
   is for a later phase's post), and a throttled or unavailable check changes nothing. Once marked,
   no check calls Meta until the owner connects again. A reconnect of the same Page replaces the
   ciphertext in place and clears the mark; a different Page disconnects the old row first.
7. **Disconnect writes our side only and is not behind the flag** (the INV-5 rule for
   disconnects): the ciphertext is nulled and the row dated. The page links the owner to Facebook's
   Business Integrations settings to remove the app on Meta's side; no call to Meta is made, since
   the only token we hold is the Page's and app deauthorization needs the user's.
8. **The OAuth `state` is a random value in an httpOnly cookie** scoped to `/account/social`, ten
   minutes, compared by the callback route and cleared. The callback refuses a mismatch, a cancel
   or a missing code before reading anything from Meta. The tenant is always the signed-in
   session's, never a form or query field.
9. **`SOCIAL_POSTING_LIVE`, its own module, off.** Exactly `true` turns the page, the actions and
   the callback on. No env file sets it. While off, `/account/social` and the callback answer 404
   and the connect action redirects home without a read. `launch-flags.ts` is untouched (#157 owns
   it).
10. **Business Profile posts (`createPost`) gain a photo, a button, and the offer and event kinds.**
    `localPostBody` builds Google's v4 `LocalPost`: `media[{PHOTO, sourceUrl}]`,
    `callToAction{actionType, url}` (`CALL` takes no url, every other button needs an https one),
    `topicType` STANDARD, OFFER or EVENT, `event{title, schedule}` with dates and times as strings in
    the location's own zone, and `offer{couponCode, redeemOnlineUrl, termsConditions}`. Google's
    limits are refused before any request. An offer takes no button (Google draws its own). The
    fake runs the same checks. Nothing calls it live: `GBP_ENABLED` stays false and no code path
    posts.
11. **No consent grant is recorded at connect.** Connecting is the owner's own act on Facebook's
    dialog and writes nothing on their behalf. A post is an action on their behalf and needs an
    `action_log` row on a `posts` grant (INV-1); that grant, its wording and its compliance review
    belong to the posting phase (Social 7 of 8), which must not post without one.

## Meta App Review: the screencast and the permission notes
App Review needs a screencast of the connect flow working in test mode and a use-case note per
permission. The flow to record, on a test user who administers a test Page with a linked Instagram
professional account:

1. Sign in to `/account` as the test business's owner and open `/account/social`
   (`SOCIAL_POSTING_LIVE=true` on a preview deployment; `META_APP_ID`, `META_APP_SECRET` and
   `SOCIAL_TOKEN_ENCRYPTION_KEY` set).
2. Press "Connect with Facebook". The Facebook dialog opens on the app and lists the five
   permissions. Allow them all.
3. Facebook returns to `/account/social/callback`; the page shows "Connected", the Page name and
   the Instagram username.
4. If the test user manages several Pages, show the chooser and pick one.
5. Press "Disconnect"; the page shows "Disconnected". Then in Facebook settings, Business
   Integrations, show the app listed and remove it.
6. Connect again, then remove the app at Facebook first; reload `/account/social` after an hour (or
   explain the hourly check) and show "Reconnect needed".

Permission notes, in the shape Meta's form asks for (what we do with it, why the person benefits,
where in the screencast it appears):

| Permission | Use | Benefit to the person | Screencast |
|---|---|---|---|
| `pages_show_list` | List the Pages the signed-in admin manages so they pick the one for their business | They choose the exact Page; nothing else is read | Step 2 to 4 |
| `pages_manage_posts` | Publish posts to the chosen Page only when the owner asks for one (later phase) | Their Page stays active without them writing each post | Step 3 (the connected state); posting is shown once built |
| `pages_read_engagement` | Read reach and engagement of posts we published, shown to the owner | They see whether a post did anything | As above |
| `instagram_basic` | Read the professional account id and username linked to the chosen Page, shown back to the owner | They see which Instagram account is connected | Step 3 |
| `instagram_content_publish` | Publish to that Instagram account only when the owner asks (later phase) | Same as Page posts, on Instagram | As above |

Data handling statement for the form: we store the Page id and name, the Instagram account id and
username, the granted permissions and the Page access token, encrypted at rest, readable by the
server only. We store no user token and no profile data of the person who signed in. The owner can
disconnect from `/account/social` at any time, which deletes the token, or remove the app in
Facebook's settings. Nothing is posted in this phase.

Still Brendan's, on app 1681049443552293 (Product's list of Nov 11, review 5852605045 on the PR;
Tech Provider registration, the privacy and Terms URLs, the app domain and the contact email were
done on Nov 10, and DNS domain verification is not needed for now):
1. the 1024x1024 app icon;
2. the use-case customization: Facebook Login for Business, and the Instagram use case;
3. registering the redirect URI `https://customerready.app/account/social/callback` as a Valid
   OAuth Redirect URI;
4. the test-mode run (the screencast above);
5. App Review, after the test-mode run.

## Consequences
- A business can connect a Page and see both accounts, once 0058 is applied, the three env values
  are set and the flag is on. Nothing posts anyone yet; the posting phase adds the consent grant.
- Before App Review completes, only people with a role on the unpublished app can grant the four
  reviewed permissions; a customer's grant would come back `permissions_missing`.
- With no store wired (postgres mode before 0058 is applied) or no sealing key, `/account/social`
  shows its unavailable line and every action refuses. The postgres adapter lands after 0058 is
  applied (the 0046 precedent); the in-memory store is the only one.
- A long-lived Page token does not expire on its own, but it stops working when the admin's
  password changes, the admin loses the Page, or the app is removed. The hourly check turns each
  of those into "reconnect needed" within an hour of the next visit.
- Legal, not done here: a privacy notice line for social data and the Meta Platform Terms review
  (the issue's legal gate).

## What must not change, and the test that pins each
- The five permissions and nothing else: `src/lib/providers/meta/graph.test.ts`.
- Tokens never on a view, a result, a log or the HTML: `src/app/_lib/social/connect.test.ts`,
  `src/app/control/account/social/page.test.ts`.
- One Page per tenant, one tenant per Page, service role only:
  `src/lib/providers/db/social-connections-migration.test.ts`.
- Flag off, nothing serves: `src/app/control/account/social/page.test.ts`.
- A post's shapes and limits: `src/lib/providers/gbp/http.test.ts`.

## Not done here
The live test-mode connect (needs the unpublished app's secret, a test user and a preview
deployment; Brendan's run, so the PR says Refs, not Fixes); applying 0058; the postgres store;
the link from `/account` to `/account/social` (`page.tsx` is owned by open PRs; one line beside the
Business Profile section once they merge); an `/ops` view; posting itself and its consent grant
(Social 7 of 8); a privacy notice line for social data.
