/**
 * Issue #68, ADR-0052: Growth owner text alerts, a code flag, false. While
 * false: /account shows no alert section and every owner action refuses; no
 * Growth tenant gets a tracking number (Command keeps #11's, under
 * CALL_TRACKING_LIVE); and no alert is considered, recorded or sent.
 *
 * Flipping it is Brendan's call, in a reviewed commit, after: #11
 * (CALL_TRACKING_LIVE) is live; the real CustomerReady-campaign `SmsSender`
 * is wired and the inbound handler routes owner STOP, START and HELP here;
 * all three triggers the opt-in and /account promise stay wired, so the
 * screen never promises an alert that cannot come: `alertOnMissedCall` from
 * the call webhooks, `alertOnInboundText` from the inbound text webhook for a
 * recorded text from a number with no open conversation, and
 * `alertOnFormRequest` from the quote form's handler once a request is
 * stored; the CustomerReady campaign on the primary brand is approved; migration 0050
 * (`sms_consent_events`, which keeps an owner's STOP when it cannot be saved otherwise) is confirmed applied, which
 * is Brendan's call at go-live: do not turn this flag on before that; migration 0052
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
