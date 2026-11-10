/**
 * Issue #68, ADR-0050: Growth owner text alerts and the missed-call instant
 * reply, a code flag, false. While false: /account shows no alert section and
 * every owner action refuses; no Growth tenant gets a tracking number (Command
 * keeps #11's, under CALL_TRACKING_LIVE); no missed call plays the prompt; no
 * alert or reply is considered, recorded or sent; and the gather webhook
 * answers 404.
 *
 * Flipping it is Brendan's call, in a reviewed commit, after: #11
 * (CALL_TRACKING_LIVE) and #12 (the HoundStackISV account, subaccounts, the
 * real `SmsSender`, suppression, STOP, HELP and START, metering) are live;
 * the CustomerReady campaign on the primary brand is approved; migration 0050
 * is approved and applied and its postgres store is wired; the compliance
 * officer has ruled on the opt-in words, the alert, the prompt and the reply
 * (`GROWTH_SMS_COPY_STATUS`); Privacy and Terms carry the SMS terms (#74);
 * and the /account section is screenshot-proven at 390 and 1280.
 *
 * Even with it on, nothing sends until the relevant campaign is approved:
 * every send asks `SmsSender.campaignApproved` first.
 *
 * `as boolean` keeps both branches type-checked while the value is false.
 */
export const GROWTH_SMS_ALERTS_LIVE = false as boolean;
