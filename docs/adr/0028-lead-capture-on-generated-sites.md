# ADR-0028: A published site takes quote requests through one pack-defined form, inert everywhere else

- Status: **Accepted** by Brendan on 2026-10-01, in this session's chat. Build the form now, switched off until email, billing and public sites are live.
  compliance rules LF1 to LF10 (rule 6: outbound email and third-party personal data).
- Date: 2026-10-01
- Related: ADR-0003, ADR-0005, ADR-0007, ADR-0008, ADR-0012, ADR-0017, ADR-0022; INV-4, INV-7,
  INV-8, INV-9, INV-10, INV-12, INV-20, INV-25, INV-27, INV-30; docs/06 sections 9 to 11; SG6; the
  last paragraph of the 2026-09-29 privacy and terms ruling.

## Context
Brendan: "we should be oriented towards lead generation for these websites, we want to prove we can
convert without them lifting a muscle." A generated site offers call, and text only with
`acceptsTexts`. It has no form, and the tenant CSP sets `form-action 'none'`. Three facts bound the
design. No site is published yet, because publishing needs live billing and the product domain. The
transactional sender (Workspace SMTP) is not live. And compliance has reserved the notice a tenant
site needs "before the first published site takes a visitor's details".

## Decision
1. **One form, with fields fixed by the pack.** `packs.ts` gains `leadForm`, which holds: fields from a closed `LeadFieldKey` union, at most one extra field per pack,
   placement, and the button label (never "Submit"). Every form has name and phone (required), email
   (optional) and "What do you need?" (optional, 1000 characters). Extras: trades "Town or ZIP",
   auto_marine "Year, make and model". The form goes on the contact page, plus the home close on
   every pack whose dominant action is not a call. trades_emergency keeps the call primary. The model
   chooses nothing here (ADR-0007). **medical_dental ships with `leadForm: null`** until an INV-12
   ruling. If we store an appointment request for a practice, it is likely PHI and likely makes us a
   business associate, which needs a BAA chain through Supabase and Vercel (cost unverified). No
   rating, satisfaction or feedback key may ever join the union (INV-4).
2. **Live only on a paid, published site, decided per request.** The stored page always carries the
   form inert: a disabled fieldset, no `action`, and a fixed line saying it takes requests once the
   site is published (samples carry SG6's sentence). The serve route turns it live with one sentinel
   substitution, and only when all of these hold:
   - tenant `status = 'live'` with `published_at` set;
   - an active live-mode subscription;
   - `LEAD_FORM_ENABLED`, and `LEAD_FORM_SECRET` set;
   - a transactional sender configured;
   - the tenant is not a sample.

   Only that response carries `form-action 'self'`. Previews (INV-10) and claimed but unpaid sites
   never collect. The switch is per request so stored bytes stay immutable (ADR-0012, INV-20). A
   cancel turns the form off on the next request, and no state change costs a regenerate.
   **Departure from the brief:** an account page the owner is never told to check is storage, not
   delivery, so there is no live form without email. That costs zero real requests today, because
   nothing can publish before billing.
3. **The endpoint, `POST /_lead` on the tenant host,** decided first in the middleware like
   `/_media`. Checks run in this order:
   - 404 before the body is read unless the tenant is live-eligible;
   - same Origin; urlencoded only; 16 KB cap (8 KB until issue #941);
   - a honeypot (off-screen, `aria-hidden`, `tabindex=-1`);
   - a time trap, a per-response HMAC over slug and issue time, accepted at 3 seconds to 24 hours
     old (form pages serve `private, no-cache`);
   - throttles on the existing insert-if-absent throttle: 3 an hour per visitor, keyed by an HMAC of
     the IP so no IP is stored or reversible; 30 a day per tenant; 3000 a day per deployment;
   - zod against the pack's fields.

   A bot failure gets the normal "sent" page and stores nothing. A validation failure gets "not
   sent" with the phone number. No CAPTCHA vendor and no script (INV-30). More filtering waits for
   a measured spam rate.
4. **Storage: `site_leads`,** an additive migration at the next free number. Columns: tenant_id (FK,
   cascade), received_at, name, phone, email, message, extra (size-checked jsonb), pack,
   form_version, notified_at, notify_attempts, owner_seen_at, not_request_at, and purge_after (a
   CHECK holds it to received_at plus 180 days at most). form_version is the pinned SHA of the labels
   and consent line the visitor saw. No IP and no user agent are kept. Access follows the 0014
   pattern: RLS on with no policies and all privileges revoked. service_role then gets select, insert
   and delete, plus update on the state columns and purge_after, which a trigger lets move only
   earlier. All access goes through `Db.siteLeads`, tenant key required. The isolation test adds a
   case: slug A never reads slug B's requests. The one cross-tenant method returns counts only.
5. **Retention.** A request is deleted 180 days after receipt or 30 days after the subscription ends,
   whichever comes first. A daily cron behind `CRON_SECRET` does it. The owner can delete one request
   or download all of them as CSV (INV-27). A visitor asking The North for deletion is handled by
   CLI.
6. **Delivery.** `after()` sends `lead_received` to the account address only. It is plain text with
   the fields, Reply-To is the visitor's email when given, and it carries one tokenless account
   link. A 15-minute cron retries three times, then shows the count in /ops needs-attention. We send
   nothing to the visitor, so the form cannot relay mail and CAN-SPAM never engages. We text nobody
   (INV-7). /ops shows counts, unnotified counts and cap hits, never a visitor's details.
7. **Consent line, beside the button** (growth drafts, compliance rules). It says the details go to
   the business so they can call, text or email about this request. It says CustomerReady runs the
   site for them and uses the details for nothing else, and it links the privacy notice. The owner's
   reply is one-to-one and the consumer started it. The FCC one-to-one consent rule was vacated
   (11th Cir., 2025-01-24), and nothing here relies on it either way.
8. **The honest count.** The account page shows "Requests from your website: N this week, M last
   week": the rows since publish, minus those the owner marked as not a request. It shows no
   benchmark, trend, value or comparison. Until compliance rules on a measured run, the landing page
   states mechanics only: "Your site has a short request form. Requests come to your email and your
   account." It may not say "more leads", give a rate or a number, or imply that we answer
   requests.

## Consequences
- **Compliance items:**
  - LF1: the tenant-site privacy notice.
  - LF2: the consent line, under the TCPA and state mini-TCPAs.
  - LF3: `lead_received` joins the INV-8 union, with a visitor Reply-To.
  - LF4: medical_dental stays off until the INV-12 ruling.
  - LF5: forms are inert on previews and samples, and `/_lead` 404s there, by test.
  - LF6: `form-action 'self'` appears on live responses only.
  - LF7: `site_leads` is unreachable from `providers/outbound`, by scan.
  - LF8: the product privacy page's PV2, PV4 and PV7 cover visitors.
  - LF9: forms and the sent page state nothing outside business_facts, including no response time
    unless `responsePromise` holds it.
  - LF10: the landing line in decision 8.
- **Build:**
  - industry-analyst: `leadForm` in `src/lib/industry/packs.ts`. The roster gives packs to the
    analyst, not the pipeline as briefed.
  - pipeline-engineer: `src/lib/schemas/lead.ts`, and gate checks that the form matches its pack,
    inputs are labeled, the consent and honeypot are present, and no `action` is stored.
  - designer: the form, the sent and not-sent pages and the privacy page in `src/lib/render/**` and
    `src/lib/design/**`, inert and live in all five themes, with screenshots at 390 and 1280.
  - platform-engineer: the migration, `src/app/site/%5Flead/**`, the serve switch and `csp.ts`,
    `src/middleware.ts`, `src/app/_lib/leads/**`, the account view and CSV, /ops counts and both
    crons.
  - integrations-engineer: `Db.siteLeads`, then `lead_received` after LF3.
  - growth: copy and the notice.
  - qa-verifier: one end-to-end request on a scratch published tenant.
- **Cost,** assuming 20 requests a tenant a month [I]:
  - Storage: 12 MB at 100 tenants and 120 MB at 1000, inside Supabase Pro.
  - Email: about 70 a day at 100 tenants and 670 at 1000, inside the Workspace ceiling, but plan a
    dedicated transactional sender before 1000 (about $20 a month, unverified).
  - **About $0.00 per tenant at 100, about $0.02 at 1000.** The throttle-row sweep owed since 0015
    becomes due.
- **Operator minutes:** zero per tenant. No per-tenant setup: the pack sets the fields and the
  account address gets the email. A CLI deletion takes about 5 minutes, rarely.
- **One-way door:** the first stored real request starts a retention and deletion duty. Everything
  else reverses with `LEAD_FORM_ENABLED`, which makes every site inert on the next request.
