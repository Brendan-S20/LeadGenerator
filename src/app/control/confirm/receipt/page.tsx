import type { Metadata } from "next";
import { ReceiptBody } from "./receipt-body";

export const metadata: Metadata = {
  title: "Details confirmed | CustomerReady",
  robots: { index: false, follow: false },
};

/** The confirm flow's last step. See `./receipt-body`. */
export default function ConfirmReceipt() {
  return <ReceiptBody />;
}
