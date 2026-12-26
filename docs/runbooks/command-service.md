# Runbook: Command service lines (quarterly refresh, ad landing pages, quarterly call)

Issue #70, ADR-0043. Everything below works in /ops today. Owner-facing parts (the /account section,
the landing page on the tenant site, every email) stay off until `COMMAND_SERVICE_ENABLED` is true and
the support inbox is proven live (`CONTACT_INBOX_LIVE`).

Who: **the operator** is whoever holds an /ops write session and reads support@customerready.app.
Today that is Brendan. **The owner** is the Command customer. Times are measured estimates for one
tenant, not yet observed in production; replace them with real numbers after the first quarter.

## Labor budget

The business case (docs/00-business-case.md, section 4.1) costs human time at a $50 loaded hourly rate
and sets the target at under 10 minutes per tenant per month. Command is $549 a month, $1,647 a
quarter. The table is the quarterly labor these three lines add for one Command tenant.

| Line | Operator minutes a quarter | Cost at $50/hour |
|---|---|---|
| Quarterly refresh | 45 | $37.50 |
| Quarterly call (prep, call, notes) | 45 | $37.50 |
| Ad landing pages (two a quarter) | 12 | $10.00 |
| Call times upkeep (shared, per tenant at 20 tenants) | 2 | $1.67 |
| **Total** | **104** (about 35 a month) | **$86.67** (5.3% of the quarter's price) |

These three lines alone are about 35 minutes a month, more than three times the 10-minute target. The
price covers the money ($86.67 of $1,647). The target is about how many tenants one person can run, and
these lines break it. The analyst should take this up before Command is sold (see "Open" below).

## 1. Quarterly refresh

The queue is /ops/command, "Refresh queue". A tenant is due 91 days after its last refresh started,
or 91 days after its plan started. It shows as "Due soon" 14 days before that day.

| Step | Who | Where | Minutes |
|---|---|---|---|
| 1. Pick the next "Overdue" or "Due soon" tenant. Write the season note: services in demand, hours, photos. | Operator | /ops/command, Start refresh | 5 |
| 2. Make the fact changes the note calls for. A paid tenant's edits wait for the owner to confirm them (ADR-0041). | Operator, then owner | /ops/prospects/&lt;slug&gt;#facts | 15 |
| 3. Ask for new photos if the season needs them, through the existing photo link. | Operator, then owner | /ops/uploads | 5 |
| 4. Regenerate once the facts are confirmed. | Operator | /ops/generation | 5 |
| 5. The owner reviews the new pages and presses Confirm and publish (ADR-0034). The regenerate made the old review stale, so the site cannot publish without this. | Owner | /account | 0 for us |
| 6. Close the refresh: one line per change, in plain words the owner will read. No em dash; the close refuses one. Close also refuses until step 5 happened after step 1. | Operator | /ops/command, Close refresh | 10 |
| 7. Email the owner what changed. Once only. | Operator | /ops/command, Email the owner | 5 |

The season note never reaches the model or the page. Only confirmed facts do (INV-9).

## 2. Ad landing pages

On the owner's request (by email to the named contact, a change request, or on the call).

| Step | Who | Where | Minutes |
|---|---|---|---|
| 1. Check the service and the area are both in the confirmed facts. If not, edit the facts first (the owner confirms). | Operator | /ops/prospects/&lt;slug&gt; | 2 |
| 2. Make the page: tenant, service and area exactly as the facts spell them, and the owner's request. The page is refused if the site has no page for that service, if it would pass the plan's page cap, or if the publish gate blocks it. | Operator | /ops/command, Make page | 2 |
| 3. Send the owner the address: `https://<their site>/go/<service>-<area>`. They see it listed in /account too. | Operator | email | 1 |
| 4. Take it down when the campaign ends. | Operator | /ops/command, Take down | 1 |

The page uses the site's own copy for that service, has no menu link, is in no sitemap and is always
noindex. If Brendan ever wants these indexed, each page must also pass `canPublishCityPage` (INV-15)
and compliance reviews the change first.

## 3. Quarterly call

**The call is for site updates only. It is never a sales call:** do not offer or sell a plan, an add-on
or anything else on it. /start tells every owner "We will not call you to sell you something."

| Step | Who | Where | Minutes |
|---|---|---|---|
| 1. Each week, add open times for the next few weeks, in Eastern time. A booked time cannot be withdrawn. | Operator | /ops/command, Open call times | 10 a week, shared |
| 2. The owner books, moves or cancels in /account, at least 24 hours ahead. Each change emails the owner and the named contact with a calendar file, from and replying to support@customerready.app. | Owner | /account | 0 for us |
| 3. Before the call: read the last refresh, open change requests and the site. | Operator | /ops | 10 |
| 4. The call, to the phone number on the site. Booking is refused when the site has none. | Operator and owner | phone | 30 |
| 5. After the call: start the refresh or make landing pages from what was agreed. | Operator | /ops/command | 5 |
| If the operator cannot make it: cancel the booking. The owner gets the cancel email and books again. | Operator | /ops/command, Cancel call | 1 |

## Named contact

Every Command tenant's named contact is support@customerready.app. An operator can set another of our
own @customerready.app addresses per tenant in /ops/command, "Named contacts". Leave it blank to go
back to the default. An outside address is refused, because the named contact gets a copy of every
booking email with the owner's address on it.

## Open

- Brendan: confirm Workspace lets the SMTP account send as support@customerready.app, then set
  `CONTACT_INBOX_LIVE` with its journal line (KK10-C1).
- Analyst: the 35 minutes a month above against the 10-minute target.
