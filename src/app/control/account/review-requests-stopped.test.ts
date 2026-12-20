import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { OwnerReviewView, ReviewCustomerStatus } from "@/app/_lib/review-requests/store";
import { ReviewRequestsSection } from "./review-requests";

const noop = async () => {};
const SENT = "2026-10-01T15:00:00.000Z";
const REMINDED = "2026-10-08T16:00:00.000Z";

function render(status: ReviewCustomerStatus, reminderCancelable = false): string {
  const view: OwnerReviewView = {
    kind: "ready",
    reviewUrl: null,
    max: 500,
    customers: [{ id: "c1", name: "Ann", email: "ann@example.com", addedAt: SENT, status, removable: false, reminderCancelable }],
  };
  return renderToStaticMarkup(
    createElement(ReviewRequestsSection, { view, addAction: noop, uploadAction: noop, removeAction: noop, cancelReminderAction: noop, timeZone: "America/Detroit" }),
  );
}

const status = (html: string) => /<p class="rv-status">([^<]*)<\/p>/.exec(html)?.[1];

describe("review requests list: stopped mail", () => {
  it("says what happened and that no more email goes", () => {
    expect(status(render({ kind: "stopped", reason: "unsubscribe", sentAt: SENT, remindedAt: null }))).toBe("Sent Oct 1. Unsubscribed. No more email will go to this address.");
    expect(status(render({ kind: "stopped", reason: "hard_bounce", sentAt: SENT, remindedAt: null }))).toBe("Sent Oct 1. Bounced, stopped. No more email will go to this address.");
    expect(status(render({ kind: "stopped", reason: "complaint", sentAt: SENT, remindedAt: REMINDED }))).toBe(
      "Sent Oct 1. Reminder sent Oct 8. Marked as spam, stopped. No more email will go to this address.",
    );
    expect(status(render({ kind: "stopped", reason: "operator", sentAt: null, remindedAt: null }))).toBe("Not sent. Stopped. No more email will go to this address.");
  });

  it("never implies a retry, and offers no reminder button", () => {
    const html = render({ kind: "stopped", reason: "hard_bounce", sentAt: SENT, remindedAt: null });
    expect(status(html)).not.toMatch(/retry|try again|will send|within the hour|Reminder (Oct|due)/i);
    expect(html).not.toContain("Cancel reminder");
  });

  it("keeps the existing sent and reminded lines for customers who are not suppressed", () => {
    expect(status(render({ kind: "sent", sentAt: SENT, reminderDue: REMINDED }, true))).toBe("Sent Oct 1. Reminder Oct 8.");
    expect(status(render({ kind: "reminded", sentAt: SENT, remindedAt: REMINDED }))).toBe("Sent Oct 1. Reminder sent Oct 8.");
  });
});
