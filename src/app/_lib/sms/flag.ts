/**
 * Issue #12, ADR-0050: missed-call text-back and two-way texting, a code
 * flag, false. While false: /account shows no texting section and every
 * owner action refuses; the one send path refuses before it reads a store
 * or a credential; the inbound text and keypress webhooks answer 404 before
 * reading a signature; a missed call is not offered a text; and no
 * subaccount is created or closed. /ops still shows the read-only texting
 * view, which is empty.
 *
 * Texting also needs CALL_TRACKING_LIVE: the texts come from the #11
 * tracking number. Flipping this is Brendan's call, in a reviewed commit,
 * after: the HoundStackISV primary profile and The North Consulting LLC
 * primary brand exist; a client's secondary brand and campaign are approved
 * (the per-tenant `approved` status gates every send anyway); migration 0050
 * is approved and applied and its postgres store is wired; migration 0080 is applied
 * (the registration steps, `register.ts`); the subaccount
 * token lookup for webhook signatures is wired (`subaccountTokenLookup`, done); the
 * compliance officer has ruled on the consent and keyword wording
 * (`SMS_COPY_STATUS`) and on INV-7 as amended; Privacy and Terms carry the
 * SMS terms (#155 put Terms section 14 and the Privacy "Texts and calls"
 * section on main; issue #12 follow-up 1 took out their "not available yet"
 * lines before the A2P brand submit); and a live test proves a missed call
 * gets one text.
 *
 * `as boolean` keeps both branches type-checked while the value is false.
 */
export const SMS_TEXT_BACK_LIVE = false as boolean;

/**
 * Issue #62: counting picture messages for usage billing, a code flag, false.
 * While false, `sms_messages.media_count` is neither written nor read, and
 * every text counts by its parts, as before. Apply migration 0079 before
 * flipping it: without the column every texting read and write would fail.
 * Flipping it bills nothing by itself (nothing calls the period close).
 */
export const SMS_PICTURE_COUNTING_LIVE = false as boolean;

/**
 * Issue #68: asking the carrier what kind of line a caller has (Twilio
 * Lookup), before a missed-call text-back. Each lookup bills, so it has its
 * own flag. While false nothing is asked, every line is `unknown` and no
 * text-back leaves. Flipping it is Brendan's call, after the per-lookup price.
 * Migration 0085 (the daily lookup cap, `lookup-cap.ts`: 25 a business, 250
 * overall) must be applied first: on a postgres deployment without it every
 * reservation fails and every line stays `unknown`.
 */
export const SMS_LINE_LOOKUP_LIVE = false as boolean;

/**
 * Whether closed periods' ledger lines go to Stripe as invoice items. The
 * adapter is sandbox only (`stripe-usage-items.ts`), so this cannot bill a
 * live customer. Before it turns on: pending items make the account page
 * refuse a plan change or cancel until Stripe has invoiced them.
 */
export const SMS_USAGE_BILLING_LIVE: boolean = false;

/**
 * Issue #12: the moment usage billing turned on, as an ISO instant. Set it in
 * the same commit that turns SMS_USAGE_BILLING_LIVE on. Only ledger lines of
 * billing periods that start at or after it are ever invoiced, so nothing
 * recorded while billing was off is billed later, the part period in which it
 * turns on included. Null or unreadable bills nothing.
 */
export const SMS_USAGE_BILLING_FROM: string | null = null;
