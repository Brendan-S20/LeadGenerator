# Research sources, verified 2026-09-20

Every number in `00-business-case.md` and every invariant in `03-compliance.md` traces here.
Re-verify anything older than 90 days before quoting it to a customer.

## Google Business Profile API and policy
- https://developers.google.com/my-business/content/prereqs
- https://developers.google.com/my-business/content/limits
- https://developers.google.com/my-business/content/implement-oauth
- https://developers.google.com/my-business/content/manage-locations
- https://developers.google.com/my-business/content/policies
- https://developers.google.com/my-business/content/sunset-dates
- https://developers.google.com/my-business/content/faq
- https://support.google.com/business/answer/7353941  (third-party management rules)
- https://support.google.com/business/answer/3217744  (bulk verification, 10+ locations of one business)
- https://support.google.com/contributionpolicy/answer/7400114  (review gating prohibition)

Key verified facts: access is an allowlist, apply by form, stated 14-day review, approval is visible as
quota moving 0 to 300 QPM. Single scope `business.manage`. 10 edits per minute per profile, uncappable.
Q&A API fully discontinued 2025-11-03. Posts, media, and all review operations remain on legacy v4.9.
30-day cache ceiling on GBP content. Client must retain ownership; control returned within 7 business days.

## FTC and review compliance
- https://www.ecfr.gov/current/title-16/chapter-I/subchapter-D/part-465
- https://www.ftc.gov/business-guidance/resources/consumer-reviews-testimonials-rule-questions-answers
- https://www.ecfr.gov/current/title-16/chapter-I/subchapter-A/part-1/subpart-L/section-1.98  (penalty amount)

Key verified facts: rule effective 2024-10-21. Penalty up to $53,088 per violation. Soliciting reviews is
permitted; sentiment-based routing is not. AI-generated reviews violate 465.2. AI-drafted merchant replies
are not addressed and are permitted.

## Competitive pricing
- https://www.thryv.com/pricing/  (Starter $99, Signature $399)
- https://broadly.com/pricing-ai-workforce/  (re-read 2026-09-29: one visible package, $799/mo, "no setup
  fees, hidden charges, or per-user fees", month to month. Corrected 2026-09-29, was Standard $399, Pro $699,
  Premium $999 plus $350 setup per the 2026-09-20 read; those cards are now hidden at every breakpoint)
- https://www.b12.io/pricing/  ($24 / $78, confirmed CURRENT 2026-09-21 by a live fetch of the page's
  own FAQ data during sprint-g verification. Capterra reports $49/$199/$399 plus a $1,999 setup, which
  conflicts with the primary source and is not used; possibly an "experts build it" track or stale)
- https://hibu.com/legal/general-terms  (domain Hibu provides "will be registered to us"; website service
  "terminable at will, unless a minimum term is specified in your Order"; on exit a licence to copy, not
  ownership. Primary source for the ownership attack; the "twelve months no exit" claim is NOT here)
- https://www.wix.com/plans  ($17.77 to $159.77)
- https://www.squarespace.com/pricing  ($25 to $139 monthly)
- https://www.brightlocal.com/pricing/ , https://moz.com/products/local  (per-location listings tools)
- https://www.merchynt.com/paige  ($99/mo per profile, AI-native GBP agent)
- https://localrank.so/  ($57 to $2,997)
- https://www.webfx.com/local-seo/pricing/  (local SEO $500 to $3,000/mo; 45% of 11-50 employee firms spend $100-500)
- https://www.omacomp.com/local-seo-cost-michigan-2026/  (Michigan consultants $1,000-$3,000/mo)

Birdeye, Uberall, Hibu, Signpost, and Web.com do not publish prices (corrected 2026-09-21: Podium
does publish, $399 Core / $599 Pro in its pricing page's own embedded price data, with $459/$689 being
the CAD secondary currency that review blogs misreport as a US increase; Broadly publishes one $799 package
with no setup fee and month-to-month terms; corrected 2026-09-29, was $399/$699/$999 plus a $350 setup per
the 2026-09-20 read). Third-party reported figures
are labeled as such in the business case and must not be quoted to a customer as fact.

## Infrastructure and cost
- https://platform.claude.com/docs/en/about-claude/pricing
- https://ai.google.dev/gemini-api/docs/pricing  (Flash promo rate doubles 2027-01-01)
- https://openai.com/api/pricing/
- https://supabase.com/pricing  (Pro $25, additional projects $10/mo each)
- https://vercel.com/pricing , https://vercel.com/docs/platforms/multi-tenant-platforms/limits
  (unlimited custom domains on Pro, 100 domain adds/hour/team, no per-domain fee)
- https://developers.cloudflare.com/pages/platform/limits/index.md  (100 projects/account, disqualifying)
- https://developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/plans/  ($0.10/hostname past 100)
- https://stripe.com/pricing , https://stripe.com/billing/pricing  (2.9% + 30c, Billing 0.7% PAYG)
- https://docs.stripe.com/billing/subscriptions/trials  (no-card trials supported)
- https://resend.com/pricing , https://resend.com/legal/acceptable-use  (cold outreach forbidden)
- https://postmarkapp.com/pricing
- https://www.twilio.com/docs/messaging/compliance/a2p-10dlc  (per-client brand registration, 5 brands per Tax ID)
- https://porkbun.com/api/json/v3/documentation  (full domain lifecycle + sandbox)
- https://developers.cloudflare.com/registrar/registrar-api/  (beta; cannot renew or transfer via API)
- https://domainnamewire.com/2026/04/23/breaking-verisign-raising-wholesale-com-prices/  (.com to $10.97 on 2026-11-01)

## Places and business data licensing
- https://developers.google.com/maps/billing-and-pricing/pricing
- https://developers.google.com/maps/documentation/places/web-service/policies
- https://terms.yelp.com/developers/api_terms/20250113_en_us/  (24h cache, no derivative database)
- https://foursquare.com/pricing/

## Could not verify, do not assume
- Whether `business.manage` requires a formal Google security assessment, and its cost and latency
- Current Twilio 10DLC fee amounts for 2026
- Bing Places partner commercial terms; Apple Business Brands API pricing and new-partner application path
- Namecheap current production API eligibility thresholds
- GoDaddy minimum-domain threshold for API access (help page and field reports conflict)
- Vercel Domains registrar markup versus registry cost
