# Issue #126 email previews

Brendan, Nov 11, 2026: the email footer says "a product of The North Consulting".

- `before/`: history, the HTML part of 23 messages at 5c87066, before the footer change (PR #198).
- `after/`: all 27 messages: 26 regenerated from main d899d9b on Nov 24, 2026, plus `ops_alert-other_request_received` (issue #240): 15 customer messages, 9 ops alerts, 3 outbound messages.
- `screenshots/`: `contact-sheet-{customer-1,customer-2,ops,outbound}.{390,1280}.png` show every message; `<name>.after.{390,1280}.png` is each one alone. The `.before.` shots are history.

Every message closes on the approved lines, in the HTML part and the text part:

- "a product of The North Consulting"
- "2222 West Grand River Avenue STE A, Okemos, MI 48864"

New in `after/` since PR #198: `review_reply_drafts`, `shop_order_paid` and `ops_alert-takedown_overdue`. The first two are not approved to send.
Changed on main since PR #198: the tagline is "Websites for local businesses", and the pause email says the site goes offline.

The values in these previews are test values: names, links, prices, and in the outbound messages the
"PO Box 4417, Grand Rapids" address, which stands in for `OUTBOUND_POSTAL_ADDRESS`. They are not what a live send would carry.

Regenerate, then shoot. Neither command sends mail or reaches the network:

    EMAIL_PREVIEW_DIR=docs/email-previews/126/after npx vitest run src/lib/providers/email/branded-mail.test.ts src/lib/providers/outbound/branded-html.test.ts
    node scripts/screenshot-email-previews.mjs
