import { LEAD_COPY } from "@/app/_lib/leads/copy";

/**
 * The words on the owner's request list controls (ll2 condition 5, INV-27).
 * NOT YET RULED: these control labels are platform's, not among the ll2, ll3
 * or ll3b pins, and go to growth and compliance before LEAD_CAPTURE_LIVE
 * flips. They render only under that constant (LL2-S1), so no visitor or
 * owner sees them today. The empty state reuses the pinned K6.
 */
export const REQUESTS_COPY = {
  heading: "Your requests",
  received: "Received",
  delete: "Delete",
  markNotRequest: "Not a request",
  undoNotRequest: "Count it again",
  notRequestBadge: "Marked not a request",
  csv: "Download all as CSV",
  none: LEAD_COPY.COUNT_EMPTY,
} as const;
