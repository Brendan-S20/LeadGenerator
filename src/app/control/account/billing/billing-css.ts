/** Embedded billing styles. Our tokens only (product-surface.ts); the card frame itself is styled through the Appearance API in stripe-js.ts. */
export const BILLING_CSS = `
.pay-body,.bill{padding:32px 20px 96px}
.bill{padding-top:40px}
.pay-body h1,.bill h1{margin:8px 0 16px}
.pay .np-eyebrow,.bill header .np-eyebrow{display:inline-block;text-decoration:none;color:var(--np-accent)}
.pay-summary{margin-bottom:20px;display:grid;gap:8px}
.pay-summary .terms{display:grid;gap:4px;padding-bottom:10px;border-bottom:1px solid var(--np-line)}
.pay-summary .terms-ship{margin:0;font-weight:700;color:var(--np-ink)}
.pay-summary .terms-coming{margin:0;color:var(--np-ink-muted)}
.pay-price{margin:0;font-weight:800}
.ownership-line{margin:20px 0 0;font-weight:700;padding-left:12px;border-left:3px solid var(--np-accent)}
.cancel-terms{margin:16px 0 0;color:var(--np-ink)}
.terms-consent{display:flex;gap:10px;align-items:flex-start;margin:12px 0;color:var(--np-ink)}
.terms-consent input{width:24px;height:24px;flex:none;margin:0;accent-color:var(--np-ink)}
.terms-consent a{color:inherit;text-decoration:underline;text-underline-offset:2px}
.pay-card{margin-top:24px;display:grid;gap:12px}
.pay-card h2{margin:0}
.card-box{min-height:120px;max-width:100%;overflow:hidden}
.card-box iframe{max-width:100%}
.pay-state{display:grid;gap:12px;margin:16px 0}
.pay-state p{margin:0}
.pay-wait,.pay-done{margin:12px 0}
.pay-done{font-weight:800}
.pay-live{min-height:0}
.pay .np-btn-block{width:100%}
.pay button:disabled,.bill button:disabled{opacity:.6;cursor:not-allowed}
.bill-plan,.bill-state,.bill-due,.change-card,.cancel-card{display:grid;gap:12px;margin-bottom:20px}
.bill-plan p,.bill-state p,.bill-due p,.change-card p,.cancel-card p{margin:0}
.bill-due{border:2px solid var(--np-danger)}
.bill-plan-name{font-weight:800}
.bill-section{margin:28px 0}
.bill-section h2{margin:0 0 8px}
.bill-section p{margin:0 0 12px}
.bill-live{display:grid;gap:12px}
.bill-live:empty{display:none}
.bill .confirm{margin:0 0 16px;padding:12px 14px;border:1.5px solid var(--np-accent);border-radius:var(--np-radius-m);background:var(--np-surface-alt)}
.bill-msg{display:grid;gap:12px;margin-top:16px}
.bill-msg p{margin:0}
.card-form{display:grid;gap:12px}
.card-form p{margin:0}
.row-actions{display:flex;flex-wrap:wrap;gap:12px;align-items:center}
.plan-list{list-style:none;margin:12px 0 0;padding:0;display:flex;flex-wrap:wrap;gap:10px}
.bill-back{margin-top:32px}
.bill-back a{color:var(--np-accent)}
@media (max-width:640px){
  .row-actions{flex-direction:column;align-items:stretch}
  .row-actions .np-btn,.plan-list .np-btn,.bill-state .np-btn,.bill-plan .np-btn{width:100%;text-align:center}
  .plan-list{flex-direction:column}
}
`;
