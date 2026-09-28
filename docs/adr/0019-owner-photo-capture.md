# ADR-0019: Owner photos arrive by a stored single-use link, land private and pending, and reach a site only through operator review and a QA-gated re-dress

- Status: accepted (Brendan, in writing, 2026-09-25: "Accept ADR-0019 and start the photo
  upload build")
- Date: 2026-09-24, accepted 2026-09-25
- Related: ADR-0004, ADR-0005, ADR-0007, ADR-0008, ADR-0012, ADR-0017, ADR-0018; INV-1, INV-2,
  INV-7, INV-10, INV-12, INV-14, INV-27, INV-28; docs/09-imagery.md; migration 0002

## Context
Backlog item 8. The slot asks (`src/lib/photos/slots.ts`) and the page (`/u/[token]`) exist; storage
does not. Five facts shape the rest. (1) Migration 0002 is live: `photo_requests.token` holds the
credential in plaintext, and `photo_request_by_token` is a security-definer function that anon can
call over the API by default. (2) Vercel refuses a function request body over 4.5 MB (functions
limits page, updated 2026-08-24, read today); one 12 MP phone JPEG is 3 to 6 MB. (3) The page's
`capture` attribute opens the camera and hides the camera roll on most phones, and the camera roll
is where the photos are. (4) The middleware matcher skips `/api/`, so a handler there answers on
every tenant and custom host. (5) A served site is immutable and a later ready version loses
(ADR-0012 decision 2, ADR-0017 adapter decision 1), so photos cannot reach a site by generating.

## Decision
1. **Minting.** A link is minted only for a tenant with an attached account (claimed or later): a
   photo ask to an unclaimed prospect is a cold message asking a stranger for a copyright licence.
   Phase 1 mints by operator CLI (`npm run photo-link -- <slug>`), the discover and import-prospect
   trust boundary. Not the ops console: a mint writes a row acting on a tenant, which INV-28 clause 5
   forbids there and which needs a named actor a shared passphrase cannot give. Slice C moves minting
   to the signed-in account page, one tap, with a QR code when the owner is on a desktop. The token
   is 16 random bytes, 22 base64url characters; the link is about 50 characters. Only its SHA-256 is
   stored; the plaintext lives in the CLI output and the message. Not ADR-0008's derived token: a
   derived token cannot die after use, and ADR-0008 itself says the token becomes a row once the
   table exists. The row keeps ADR-0008's four properties: bound to one tenant, expiring, refused
   with a 404 in plain words, `no-store`. A link dies at the first of: 14 days (0002 says 30; this is
   a write credential inside a forwardable text, and a resend is one command), the owner tapping
   "I'm done", 24 accepted photos, a newer link for the same tenant, or an operator revoke. It goes
   out as transactional email to the account address (INV-8). A text sent by hand from Brendan's own
   phone is outside the product; compliance rules on INV-7 before the first one.
2. **Surface.** Control host, `/u/<token>`, and the upload handler beside it, never under `/api/`;
   it checks the control host itself too. The `/api/photos` stub is deleted. Not the preview host,
   which would need a second credential or an ungated path inside the preview gate, the hole
   ADR-0008 closes. First screen: the consent text and one button, "Agree and add photos". Then one
   row per slot, required first, with the existing asks; `accept="image/*"` and no `capture`. Taps:
   link, Agree, three per slot, Done; about 20 for trades_replacement's six required slots. With
   JavaScript (the primary path) each photo is downscaled in the browser to 2560 px JPEG on
   selection and sent alone, with per-row progress, one automatic retry, then "Try again"; a client
   upload id makes a retry idempotent, so the owner never waits at the end. Without it, each row is
   its own form, one original per post, 4 MB cap. Reopening the link shows filled rows. Headers:
   noindex, `no-store`, `Referrer-Policy: no-referrer`, self-only CSP, no third-party resource.
3. **Storage.** Private bucket `owner-photos`, no public URL, no signed URL to any browser, reached
   only through a storage provider (ADR-0005) with a required tenant key and no cross-tenant list
   (ADR-0017 decision 3); a files-mode fake. Key `<tenant_id>/<media_id>/master.jpg`, never a slug.
   The boundary runs in this order and nothing touches storage until the last step: control host;
   token live (404 before the body is read); grant present; caps (3 per slot, 24 per link, 60 live
   per tenant); body capped at 4 MB while streaming; slot id in the pack allowlist; magic bytes JPEG,
   PNG or WebP only (never the extension or Content-Type; SVG, GIF, TIFF, PDF, HEIC refused in
   plain words); decode under a 40 MP limit; short edge at least 720 px; orient, sRGB, re-encode to
   at most 2560 px JPEG with no metadata copied; a same-tenant duplicate hash returns the existing
   row. Then store, then insert, deleting the object if the insert fails. Re-encoding is the
   sanitizer: a polyglot or a metadata payload does not survive a pixel round trip, so storage never
   holds a byte the uploader chose, and 0002's `exif_stripped` is true by construction. Originals and
   original file names are never stored or logged (a file name can be a customer's address).
4. **Consent.** Draft wording, which compliance reviews before any real owner sees it: "These photos
   are for [Business]'s website. By tapping Agree you confirm they are your business's photos or you
   have permission to use them, and that anyone recognizable in them has agreed to appear. You let
   Northlight store, resize and crop them, and show them on your website and its private preview,
   nowhere else. We remove location data. We look at every photo before it goes up, and we take any
   photo down when you ask." The tap writes one `consent_grants` row: class `site_photos` (new),
   method `photo_link` (new), granted_by the link id and account id, evidence the exact rendered
   wording plus a wording version. No byte is accepted before it exists. Not class `media`: that is
   INV-1's Google class, and a site grant that satisfied a `media` lookup would let a later profile
   photo push run on consent the owner never gave for Google. Not a new licence table: the ledger
   already has the append-only triggers, exact wording and revocation. Each promote that places or
   removes owner photos writes one `action_log` row on that grant, and the transactional "your
   photos are up" email stamps `notified_at`. Compliance amends INV-1's class list.
5. **Media records.** Additive to `media`: `consent_grant_id` (foreign key, restrict; CHECK
   non-null when `license = 'owner_upload'`), `review_status` (pending, approved, rejected,
   withdrawn), `reviewed_at`, `reviewed_by`, `reject_reason` (allowlist), `width`, `height`,
   `bytes`, `content_sha256` unique per tenant, `client_upload_id` unique per request. To
   `photo_requests`: `token_sha256` unique, `account_id`, `revoked_at`, `consent_grant_id`; `token`
   is retired to null (precondition: zero live rows); the lookup function is dropped. Both tables service role only (0007 revoke
   pattern). `storage_path` is a key in our bucket, CHECKed against a scheme: no third-party URL is
   ever a media pointer. `alt_text` comes from a per-slot template plus the display name ("Vandenberg
   Roofing crew on a job"), never from a model describing the photo (INV-9).
6. **Review before render.** Only `approved` renders, enforced twice: the re-dress reads approved
   rows only, and the QA gate fails any image not resolving to an approved, licensed media row of
   the same tenant. The operator sees photos in a read-only `/ops/prospects/[slug]/photos` view
   (GETs sit inside INV-28 today) showing slot, size, eligibility and the command to run, as text.
   Approval is recorded by CLI, `npm run photos -- approve|reject <slug> <ids>`, `reviewed_by`
   `operator_cli`. A button in `/ops` is the Phase 2 replacement, with operator accounts and a
   clause 5 amendment. Skipping review was rejected: a forwarded link, a customer's face or house
   number, a patient in frame (INV-12) or another firm's watermark is not reliably machine-caught.
   `approve` re-dresses in the same run, with no model call: a new version from the served version's
   stored pages and pinned presentation, photos placed, the full QA gate. On pass it promotes in one
   transaction, compare-and-set on the served version (old superseded, new ready); on fail the
   served version stays. This is the one sanctioned replacement of a served site, amending ADR-0017
   adapter decision 1; the serving path still never writes (ADR-0012). With no served version yet,
   approval only records, and the next generation's DRESS stage reads approved rows.
7. **Renderer.** Slot to position is a fixed per-pack map (ADR-0007); the model never sees a photo.
   Floors: hero long edge 1600 px and width over height 1.2 to 2.0; each before and after pair at
   1000 px long edge, same orientation; people 720 px short edge, portrait or square. Centered cover
   crop; a focal point is a Phase 2 operator field. Variants are made at approval, 640, 1280 and
   1920 wide in AVIF and WebP, never by Vercel Image Optimization, with srcset, width and height, and
   the hero eager with `fetchpriority="high"`. Served from a reserved tenant-host path behind the
   preview gate with `no-store` (INV-10), immutable once published. Zero photos: today's plates.
   Few: positions fill in pack order, a half pair never renders, and a filled pair drops its
   placeholder frame's caption, town and date, which describe a job the photos may not show. Many:
   one per position; approved extras wait unrendered.
8. **Order.** Slice A, the smallest end to end: migration (hash, revocation, media columns, enum
   and method values, function dropped, bucket), storage provider and db methods, the mint CLI, the
   consent screen and grant, single-photo upload with the full boundary, the read-only ops view.
   Proof: hostile files (HTML renamed .jpg, SVG, polyglot, 30000 px PNG, 5 MB body, foreign slot
   id), a tenant A link never writing under B, dead-link cases, and screenshots at 390 of mint,
   upload and ops. Slice B: review CLI, re-dress and promote, QA image rules, renderer fill and
   variants, serving path, ledger row and email; Lighthouse holds the gate's 90 performance and 95
   accessibility on mobile with a real hero photo.
   Slice C: account-page mint, withdrawal, a 30-day sweep of rejected objects, masters in the
   INV-27 export, and a timed real-phone walkthrough under two minutes. Rule 6: compliance reviews A
   and B before merge.

## Consequences
- **Minutes.** Owner about two. Operator, Phase 1: one to mint, one or two per upload session to
  review, re-dress unattended; about three per tenant once, near 0.25 a tenant-month over a year.
  Slice C removes the mint. Revisit when review passes one minute per tenant-month: a screen that
  flags, never approves.
- **Cost.** Typical 10 photos, 15 MB with variants; cap 60, about 85 MB. At 100 tenants 1.5 GB, at
  1000 15 GB typical and 85 GB at the cap, inside Supabase Pro's 100 GB; beyond, $0.0213 a GB-month.
  Processing is about 30 CPU seconds per tenant once, under $0.001. The real marginal cost is
  published image transfer: 1000 visits a month at 400 KB is 0.4 GB, $0.06 at $0.15 a GB beyond
  Vercel's included transfer. Under $0.10 per tenant per month at both scales.
- **One-way doors.** A wording a real owner has agreed to (narrower use is free, broader needs a new
  grant); holding a real owner's photos (deletion is the only undo); never keeping originals, which
  costs re-render quality and is accepted over the metadata risk. Everything else, expiry, caps,
  floors, variants and the CLI, is cheap to change.
- **Counsel,** per docs/09: the licence grant's wording, and whether an employee's or
  subcontractor's photo is the business's to license.

## Addendum 2026-09-27 (sprint hh): the owner image rule lives in the rendered gate
Decision 6's second enforcement ("the QA gate fails any image not resolving to an approved, licensed
media row of the same tenant") now lives in one place, `gateRenderedSite` in
`src/lib/pipeline/qa-rendered.ts`, through `RenderedGateContext.ownerPhotos` (and `pack`, for
decision 7's position map). The app copy in `promote.ts` (`ownerImageFindings`) is deleted; do not
reintroduce a second scanner beside it, since the ten sprint gg bypasses were gaps between two.

- **The map defaults to empty, never to the stored inputs' map.** `served-gate.ts` passes
  `input.ownerPhotos ?? {}`. The gate trusts the map it is handed, and a stored version still holds
  a photo withdrawn or a grant revoked since, so defaulting to it would pass that photo. Callers
  build the map from live approved rows with unrevoked grants: the promote (`gateOwnerPhotos`) and
  regenerate's carry-forward. Regenerate with nothing carried passes no map, so any drawn owner photo
  fails.
- **Findings:** `ADR-0019 image-unresolved` (a `_media` id neither placed stock nor in the map),
  `owner-photo-position`, `owner-photo-wrong-position`, `owner-photo-refused`,
  `owner-variant-unlisted`, `owner-alt-mismatch`, `owner-photo-twice`, `owner-half-pair`,
  `owner-stock-collision` (all prefixed `ADR-0019`), plus `INV-14 owner-photo-share-image` and
  `INV-14 owner-photo-in-jsonld`. Ids are read from every attribute, style and script body, parsed
  JSON-LD, comments and bare relative paths, with escapes decoded.
- **Pinned by:** `src/lib/pipeline/qa-rendered-owner.test.ts` (45 tests, the ten gg bypasses and
  their neighbours, positions, variants and alt) and `src/app/_lib/sites/served-gate.test.ts` ("fails
  a drawn owner photo unless the caller hands the gate its approved map").
- **Consequences:** no cost or operator minutes; reversible, but a regression here serves a photo
  the owner withdrew, which INV-14 and the consent's "nowhere else" forbid.

## Addendum 2026-09-28 (sprint ii): a first generation places approved owner photos (GP7)
Decision 6's last sentence ("the next generation's DRESS stage reads approved rows") as ruled in
docs/03 INV-14, "Ruling 2026-09-28, a first generation places approved owner photos", GP1 to GP7.
The pipeline half landed in wave A (0132bd0): `generateSite` and `buildCandidate` accept an
`OwnerPhotoSource`. The wiring in `generate.ts` and `regenerate.ts` is platform's, landing in sprint
ii wave C. Until a caller offers a source, no generation places an owner photo and output is
byte-identical to before; the rules below bind whatever offers one.

- **First generation only (GP1).** A source is offered on generate-on-request and on the
  regenerate's `first_generation` branch, where nothing is stored or served. Never on the served
  branch, pinned or not: `buildCandidate` refuses pin plus source, but an unclaimed tenant's
  regenerate is unpinned, so the guard is the branch. A served site takes photos only by promote.
- **Claimed and preflighted, else none (GP2, GP3).** Only for a claimed tenant whose promote step 1b
  email preflight passes, through the one exported function the promote uses, never a copy. The map
  comes from the promote's step 2 builder over live approved rows, never a stored map. A miss
  generates without photos and is not an error.
- **Recorded as an unfinished promote.** DRESS places the map, `gateRenderedSite` gates it, the
  version stores what was drawn as `ownerChange {added, removed: []}`, and the stored bytes are
  re-gated with the same map.
- **The promote finishes it (GP4, GP6).** `promoteOwnerPhotos` is awaited inside the generation's
  own promise after the write and re-read, whenever the served version's `ownerChange` is
  unfinished, whoever wrote it. Step 1 writes one `site_photos` action_log row per grant dated at
  `generation.finishedAt`; step 7 sends the approved photos-up email and stamps `notified_at`. A
  photo withdrawn or a grant revoked in between comes down in that promote, email net by id at send
  time. A preview visit may therefore cause that email, for a claimed tenant only.
- **A promote throw or refusal never becomes a failure record** next to a served site; it never
  reaches `writeFailure`. The outcome is recorded naming the slug, CF2 lists the version, the
  regenerate refuses `owner_ledger_pending`, and `photo-link --approve` on the placed ids finishes it.
- **GP5.** Nobody watches a visit-started generation, so B3's scheduled check (`/api/cron/unnotified`)
  also alerts on a served version whose `ownerChange` is unfinished 36 hours after
  `generation.finishedAt`. Joins U2, U7 and W3 before a generation places a real owner's photo. The
  `generate.ts` module comment names the promote run after the write.
- **Consequences:** no model call, no new storage, one promote per first generation with photos; $0
  per tenant. No operator step added; the alert fires only on a failure. Reversible by offering no
  source, except a sent email. Do not reverse by accident: a source on the served branch, a stored
  map, a fire-and-forget promote, or a promote error written as a failed generation.
