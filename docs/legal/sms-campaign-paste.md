# SMS campaign paste text (issue #12, B5 and B6)

Generated from `src/app/_lib/sms/campaign-paste.ts` by `npx tsx --require ./scripts/asset-stub.cjs scripts/sms-campaign-paste.ts`. Do not edit by hand:
`campaign-paste.test.ts` fails if this file and the shipped strings differ. Paste each field as it stands.
Sample values are fictional (Alder Creek Plumbing, (616) 555-0142).

## B5: CustomerReady owner alerts (The North Consulting LLC)

### Campaign form answers

- Use case: ACCOUNT_NOTIFICATION (The final type and its monthly fee are Brendan's call at the campaign step.)
- Opt-in type: Web form
- Embedded links: No
- Embedded phone numbers: Yes
- Age-gated content: No
- Direct lending or loan arrangement: No

### Campaign description

CustomerReady, a product of The North Consulting LLC, builds and runs websites for local service businesses. A business owner on a plan that includes text alerts can turn them on in their signed-in account. Alerts go only to the mobile number the owner enters, and tell them about a missed call, a new text or a new quote request for their own business. Up to 20 texts a day. No marketing or promotional texts are sent on this campaign.

### Message flow

The business owner opts in on the Text alerts section of their CustomerReady account page (https://customerready.app/account, behind sign-in). They enter their mobile number and tick an unticked checkbox, which must be ticked to turn alerts on. Its text reads: "Text me alerts from CustomerReady about missed calls, new texts and new requests for my business. Up to 20 texts a day. Msg & data rates may apply. Reply HELP for help. Reply STOP to opt out. Terms: https://customerready.app/terms Privacy: https://customerready.app/privacy" Then they press "Turn on text alerts". We record the number, the time and the exact checkbox text. One confirmation text is sent: "CustomerReady: Text alerts are on for Alder Creek Plumbing. Up to 20 texts a day. Msg & data rates may apply. Reply HELP for help. Reply STOP to opt out." Texts are not a condition of buying a plan. Screenshot of the opt-in screen: https://customerready.app/marketing/sms/owner-alerts-opt-in.png Terms: https://customerready.app/terms Privacy: https://customerready.app/privacy

### Sample messages

1. CustomerReady: Text alerts are on for Alder Creek Plumbing. Up to 20 texts a day. Msg & data rates may apply. Reply HELP for help. Reply STOP to opt out.
2. CustomerReady: Missed call for Alder Creek Plumbing from (616) 555-0142 at 2:15 PM. Reply HELP for help. Reply STOP to opt out.
3. CustomerReady: New text for Alder Creek Plumbing from (616) 555-0142 at 2:15 PM. Reply HELP for help. Reply STOP to opt out.
4. CustomerReady: New quote request for Alder Creek Plumbing at 2:15 PM. Details are in your email. Reply HELP for help. Reply STOP to opt out.

### Keywords and replies

- HELP keywords: HELP, INFO
- HELP reply: CustomerReady alerts: for help, email support@customerready.app. Msg & data rates may apply. Reply STOP to opt out.
- Opt-out keywords: STOP, STOPALL, UNSUBSCRIBE, CANCEL, END, QUIT, OPTOUT, REVOKE
- Opt-out reply: CustomerReady: You will get no more alerts. Reply START or turn them on in your account to get them again.
- Opt-in keywords: START, UNSTOP, YES, OPTIN
- Opt-in reply: CustomerReady: Alerts are back on. Msg & data rates may apply. Reply HELP for help. Reply STOP to opt out.

For B6, replace {business} with the business name on record and {site} with the client site's host.

## B6: {business} missed-call text-back

### Campaign form answers

- Use case: CUSTOMER_CARE or LOW_VOLUME (To be confirmed at the client campaign step.)
- Opt-in type: Verbal (keypress on the call)
- Embedded links: Yes
- Embedded phone numbers: Yes
- Age-gated content: No
- Direct lending or loan arrangement: No

### Campaign description

{business} uses CustomerReady to answer missed calls to the phone number on its website. When a call is missed, the caller can press 1 on the call to get one text from the business at the number they called from. After that, the business can text the caller only once the caller has texted the business, and only about the caller's request. No marketing or promotional texts are sent on this campaign.

### Message flow

The caller opts in by voice. When a call to the business's website number is missed, the caller hears this recorded offer: "Sorry we missed your call. Press 1 to get one text from {business} at the number you called from. How often depends on the conversation. Msg & data rates may apply. Reply HELP for help. Reply STOP to opt out." Nothing is sent unless the caller presses 1. On the keypress we record the number, the time and the exact words of the offer, and the caller hears: "Thanks. We are sending you a text now. Goodbye." The caller then gets one text. After that, the business can text the caller only once the caller has texted the business. Terms: https://{site}/terms Privacy: https://{site}/privacy

### Sample messages

1. Hi, this is {business}. Sorry we missed your call. How can we help? Reply here and we will get back to you. How often depends on the conversation. Msg & data rates may apply. Reply HELP for help. Reply STOP to opt out.
2. You can get texts from {business} again. How often depends on the conversation. Msg & data rates may apply. Reply HELP for help. Reply STOP to opt out.

### Keywords and replies

- HELP keywords: HELP, INFO
- HELP reply: {business} texts through CustomerReady. For help, email support@customerready.app. Reply STOP to opt out.
- Opt-out keywords: STOP, STOPALL, UNSUBSCRIBE, CANCEL, END, QUIT, OPTOUT, REVOKE
- Opt-out reply: You will get no more texts from {business} at this number. Reply START to get texts again.
- Opt-in keywords: START, UNSTOP, YES, OPTIN
- Opt-in reply: You can get texts from {business} again. How often depends on the conversation. Msg & data rates may apply. Reply HELP for help. Reply STOP to opt out.
