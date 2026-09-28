import { STOCK_WITHDRAW_REASON_LABELS } from "../banners";

/**
 * The withdraw confirm form's reason group (INV-29 P3 ruling, SR1): exactly
 * one of the three codes, as required radio buttons with plain labels, and no
 * free-text field. A server component with no state, split out of the page so
 * the screenshot harness renders the same markup the page does.
 */

export const CONFIRM_REASON_CSS = `
.ops-confirm fieldset{border:0;margin:0 0 16px;padding:0}
.ops-confirm legend{font-weight:800;margin:0 0 8px;padding:0}
.ops-confirm .ops-reason{display:flex;gap:10px;align-items:flex-start;min-height:44px;padding:8px 0;line-height:1.4}
.ops-confirm .ops-reason input{width:20px;height:20px;margin:1px 0 0;flex:none}
.ops-confirm .ops-need{margin:0 0 12px;font-weight:800;color:var(--np-danger)}
`;

export function WithdrawReasonFields({ need }: { need: boolean }) {
  return (
    <fieldset>
      <legend>Why is it coming down?</legend>
      {need ? (
        <p className="ops-need" role="alert">
          Choose one reason. Nothing was withdrawn.
        </p>
      ) : null}
      {STOCK_WITHDRAW_REASON_LABELS.map(([code, label]) => (
        <label className="ops-reason" key={code}>
          <input type="radio" name="reason" value={code} required />
          <span>{label}</span>
        </label>
      ))}
      <p className="ops-note" style={{ margin: "8px 0 0" }}>
        For a rights request, do not write the claim down anywhere here. Send the letter or message to Brendan. If it names a
        customer or asks for money, it goes to counsel before anyone replies.
      </p>
    </fieldset>
  );
}
