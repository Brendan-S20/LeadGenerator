/**
 * Issue #68, ADR-0052: Growth owner text alerts, a code flag, false. While
 * false: /account shows no alert section and every owner action refuses; no
 * Growth tenant gets a tracking number (Command keeps #11's, under
 * CALL_TRACKING_LIVE); and no alert is considered, recorded or sent.
 *
 * Flipping it is Brendan's call, in a reviewed commit, after: #11
 * (CALL_TRACKING_LIVE) is live; the real CustomerReady-campaign `SmsSender`
 * is wired and the inbound handler routes owner STOP, START and HELP here;
 * the two other triggers the opt-in and /account promise are wired:
 * `alertOnInboundText` is called by the inbox for a new inbound text (#158's
 * inbox does not call it yet) and `alertOnFormRequest` by the quote form
 * (nothing calls it yet), so the screen never promises an alert that cannot
 * come; only `alertOnMissedCall` is wired today, from the call webhooks;
 * the CustomerReady campaign on the primary brand is approved; migration 0052
 * is approved and applied and its postgres store is wired; the compliance
 * officer has ruled on the opt-in, the alerts and the keyword replies
 * (`GROWTH_SMS_COPY_STATUS`); and the /account section is screenshot-proven
 * at 390 and 1280.
 *
 * Even with it on, nothing sends until the campaign is approved: every send
 * asks `SmsSender.campaignApproved` first.
 *
 * The missed-call "press 1" text to the caller is not behind this flag: it is
 * #158's, behind its own.
 *
 * `as boolean` keeps both branches type-checked while the value is false.
 */
export const GROWTH_SMS_ALERTS_LIVE = false as boolean;
