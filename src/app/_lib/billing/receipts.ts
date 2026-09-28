import type { ReceiptLine } from "./store";

/** True when the row is test money: a test checkout row, or an invoice row whose own flag says test. Operator surfaces. */
export function receiptIsTest(receipt: ReceiptLine): boolean {
  return receipt.type === "checkout.completed" ? receipt.test : receipt.live === false;
}

/** The row's amount for an operator surface: the tier price a test checkout recorded, or the invoice's amount paid. */
export function receiptAmountText(receipt: ReceiptLine): string {
  return receipt.type === "checkout.completed"
    ? `$${receipt.priceUsd}.00`
    : `${(receipt.amountPaidCents / 100).toFixed(2)} ${receipt.currency.toUpperCase()}`;
}
