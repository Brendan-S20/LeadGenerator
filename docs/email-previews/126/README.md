# Issue #126 email previews

Brendan, Nov 11, 2026: the email footer says "a product of The North Consulting".

- `before/`: the HTML part of each template at origin/main 5c87066.
- `after/`: the same messages on this branch.
- `screenshots/`: magic link, a production error ops alert and an outbound review request, before and after, at 390 and 1280.

The only difference in all 23 files is the last footer row:

- before: "CustomerReady is a product of" / "The North Consulting LLC, 2222 West Grand River Avenue STE A, Okemos, MI 48864"
- after: "a product of The North Consulting" / "2222 West Grand River Avenue STE A, Okemos, MI 48864"

Regenerate with
`EMAIL_PREVIEW_DIR=docs/email-previews/126/after npx vitest run src/lib/providers/email/branded-mail.test.ts src/lib/providers/outbound/branded-html.test.ts`.
