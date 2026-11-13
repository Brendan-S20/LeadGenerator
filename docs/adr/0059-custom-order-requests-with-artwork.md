# ADR-0059: Custom order requests with artwork files (Shop 5 of 8)

Status: proposed, on the PR for issue #178. Migration 0063, NOT APPLIED. Built dark: SHOP_ENABLED is
unset and `CUSTOM_ORDER_INTAKE_APPROVED` is false in the tree.

## Context

Issue #178 (parent #173): most embroidery and DTF work is custom, so an apparel_print site needs a
way to ask for a quote with artwork: garment, quantity, sizes, colors, due date, notes, and PNG,
JPG or PDF files, type-checked on the server and capped in size. Requests land in the owner's
existing list with the owner's usual email; files are private to the owner (and ops), purged with
the request on the existing rule; it works with JavaScript off. The owner quotes and collects
payment from her own Stripe dashboard; no in-app quote builder.

## Decision

1. **A custom order is a quote request.** One `site_leads` row with pack `apparel_print`, the
   notes in `message`, and the order fields (`garment`, `quantity`, `sizes`, `colors`, `due_date`)
   plus `artwork_files` (a count the endpoint sets) in `extra`. So ADR-0028 applies whole: the
   eligibility checks (public surface, paid, published, a sender, the store with delivery and the
   owner's list, the notice), the honeypot and time trap, the shared throttles, `lead_received` to
   the owner's account address, the owner's list, delete and CSV, and the 180 day or 30 days after
   the end purge (ADR-0036). 0063 adds `apparel_print` to the pack CHECK. The keys are a closed
   list in `src/lib/schemas/custom-order.ts`; apparel_print rows may carry only those, and other
   packs may not carry them.
2. **Artwork lives in the database, in `site_lead_files`, deleted with its request.** One row per
   file, the bytes as bytea, a composite foreign key `(tenant_id, lead_id)` to `site_leads
   (tenant_id, id)` ON DELETE CASCADE. Every delete of a request deletes its files in the same
   statement, so retention needs no new job and no file can outlive its request or sit under
   another tenant. We chose this over a private Storage bucket because the bytes are small (Vercel
   caps a function body at 4.5 MB, so a request carries at most 4 MB) and a bucket would need its
   own purge with an orphan check. RLS on, no policy, service role select, insert and delete only;
   no update for anyone (grant and trigger).
3. **Files are proven by their bytes.** At most 4 files, 3 MB each, 4 MB for the whole body (read
   capped before parsing). The type is sniffed from the magic bytes (PNG, JPEG, PDF); the name's
   extension and any declared type must agree; a PDF naming a script, launch, embedded file or
   open action is refused. Any refusal stores nothing and answers the quote form's "not sent"
   page. Originals are kept as sent: a print shop needs full resolution, and only the owner sees
   them.
4. **The owner reads files only as downloads.** `/account/requests/file/<id>`, keyed by the
   session's tenant (another tenant's id is a 404), under the same visibility as the request list,
   served as an attachment with `nosniff` and `default-src 'none'; sandbox`. The email carries the
   count only, never a file or a file name. Ops gets no new reader: /ops stays counts only for
   requests (INV-27, LF7); "ops" access in #178 is the service role at the database, as for
   `site_leads` today.
5. **The page.** `/shop/custom-order`, built per request in the site's chrome like the shop's pages
   (ADR-0054), served only while SHOP_ENABLED is true and the served pack is apparel_print, with a
   "Custom orders" menu link. The form is multipart and needs no JavaScript. It is drawn inert (no
   action, fieldset disabled, the quote form's approved off line and the phone) unless custom
   orders are on and the tenant's form would be live; then it carries the response's token and the
   page gets `form-action 'self'`. Never indexable. The endpoint is `/_lead/custom-order`, so the
   middleware's `/_lead` rules hold it with no middleware change.
6. **Two gates, both off.** `customOrdersOn()` is SHOP_ENABLED and `CUSTOM_ORDER_INTAKE_APPROVED`, a
   code constant, false. It stays false until the legal gate on #178 is met: the tenant privacy
   notice must say that artwork files are collected, kept with the request and deleted with it.
   Proposed sentence for compliance: "If you send a custom order, the files you attach are kept
   with your request and deleted with it." The new email lines ("Garment:", "Quantity:", "Sizes:",
   "Colors:", "Needed by:", "Artwork files:") and the page's labels go to compliance with it.
   The artwork store is wired only once 0063 is applied (`custom-order-wiring.ts`, JOIN POINT).

## Consequences

- A request without files is still a request (artwork is optional): a team shirt with names only
  has no logo to send. The form says so.
- Until 0063 is applied, the database refuses an apparel_print row; the endpoint refuses before
  that anyway, because the artwork store is not wired.
- At 4 MB per request and 30 requests per tenant per day, the worst case is about 120 MB per
  tenant per day, purged within 180 days. If that grows, move bytes to a bucket keyed by the file
  row id and delete objects in the purge before the rows.
- The PDF check is a heuristic over raw bytes; a compressed object stream can hide an action. The
  download policy (attachment, sandbox, nosniff) is the real guard.

## Compliance review (hive rule 6), 2026-11-12

compliance-officer, on PR #192 at the merge of main d383e21: **PASS WITH CONDITIONS.** Nothing is
required before merge. `CUSTOM_ORDER_INTAKE_APPROVED` stays false until F1 to F7 hold.

Brendan's decision, fixed: artwork originals are stored as sent and keep their EXIF metadata,
which may include where a photo was taken. That is acceptable because the owner is the only reader
and the requester is told (F1, F2).

Rulings:
1. **The store.** PASS (ll1 Part 2 retention, ll2 condition 5, INV-27). Access is owner-only and
   session-keyed, ops sees counts only, and the cascade covers owner delete, requester deletion,
   the purge and tenant deletion.
2. **The `lead_received` lines.** PASS, no new ruling needed. These labels are approved verbatim:
   "Garment:", "Quantity:", "Sizes:", "Colors:", "Needed by:", "Artwork files:". The email carries
   the file count only.
3. **The privacy notice.** The proposed sentence in decision 6 is not enough. The approved wording
   below is rendered only on apparel_print sites:
   - **P5c:** "If you send a custom order: what you want made, how many, the sizes, the colors, the
     date you need it by, and any files you attach."
   - **P5d:** "Files are kept exactly as you send them, including details saved inside them, such as
     where and when a photo was taken. {business} can see those details when they open a file. The
     files are kept with your request and deleted with it."
4. **The form copy.** Two changes were required: the garment label loses "(shirts, hoodies, hats)",
   and the intro gains "so they can". Both are done on this PR (F4).
5. **INV-8, INV-10, third-party data, GBP, reviews, SMS.** PASS.
6. **Dark today.** PASS, confirmed.

Conditions before `CUSTOM_ORDER_INTAKE_APPROVED` flips:
- **F1. Open.** P5c and P5d ship verbatim in `/_lead/privacy` for apparel_print. The custom order's
  `form_version` hashes the notice actually served, and a test proves it.
- **F2. Done on this PR.** The upload notice under the file field, inside `form_version`: "Files are
  kept as you send them, including details such as where a photo was taken."
- **F3. Open.** LF8: the product privacy page's PV2 lists the custom order fields and the files,
  with the same location clause.
- **F4. Done on this PR.** The two copy changes in item 4.
- **F5. Open.** 0063 is applied only after the scratch proof also shows that `deleteForRequester`,
  the purge and tenant deletion each leave zero file rows. The JOIN POINT wiring then lands in its
  own commit.
- **F6. Done on this PR.** A test pins that `lead_received` never carries a file name, file bytes
  or an attachment.
- **F7. Open.** The flipping commit returns to compliance with F1 to F6 met, plus live and inert
  screenshots at 390 and 1280, on a deployment where every LEAD_FORM_ENABLED condition (ll5) holds.

Recommended, not required: a CLI listing of a requester's files, counts only, to serve P14.
