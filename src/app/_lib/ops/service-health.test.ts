import { describe, expect, it } from "vitest";
import { customerForms, healthInputFromEnv, senderKindOf, serviceHealth, type HealthInput } from "./service-health";

/** Issue #168 item 4: a broken service shows as a problem, never as "0 open". */

function input(overrides: Partial<HealthInput> = {}): HealthInput {
  return {
    backend: "postgres",
    alertRecipient: true,
    cronSecret: true,
    sender: "smtp",
    startFormServes: true,
    startFormLive: true,
    leadFormEnabled: false,
    leadCaptureLive: false,
    directoryLive: false,
    ...overrides,
  };
}

describe("serviceHealth", () => {
  it("shows OPS_ALERT_TO unset as a problem with what to do", () => {
    const view = serviceHealth(input({ alertRecipient: false }));
    const alerts = view.rows.find((r) => r.id === "alerts")!;
    expect(alerts.status).toBe("problem");
    expect(alerts.summary).toContain("OPS_ALERT_TO is not set");
    expect(alerts.action).toContain("Set OPS_ALERT_TO");
    expect(view.problems).toBe(1);
  });

  it("production today: postgres, no OPS_ALERT_TO, no SMTP reads as three problems (alerts, email, the claim form)", () => {
    const view = serviceHealth(
      healthInputFromEnv({ DATA_BACKEND: "postgres" }, "postgres"),
    );
    const byId = Object.fromEntries(view.rows.map((r) => [r.id, r]));
    expect(byId.alerts!.status).toBe("problem");
    expect(byId.email!.status).toBe("problem");
    expect(byId.email!.summary).toContain("No transactional sender");
    expect(byId.forms!.status).toBe("problem");
    expect(byId.forms!.summary).toContain("Claim sign-in form");
    expect(view.problems).toBe(3);
  });

  it("a set recipient with no sender, and a set recipient with no CRON_SECRET, are each a problem", () => {
    expect(serviceHealth(input({ sender: "none" })).rows[0]).toMatchObject({ status: "problem", summary: expect.stringContaining("no transactional sender") });
    expect(serviceHealth(input({ cronSecret: false })).rows[0]).toMatchObject({ status: "problem", summary: expect.stringContaining("CRON_SECRET") });
    expect(serviceHealth(input()).rows[0]).toMatchObject({ status: "ok", action: null });
  });

  it("files mode with the dev outbox is development, not a problem and not working", () => {
    const view = serviceHealth(input({ backend: "files", sender: "dev_outbox" }));
    expect(view.rows.map((r) => r.status)).toEqual(["dev", "dev", "ok"]);
    expect(view.problems).toBe(0);
  });

  it("a partial SMTP config is a problem that names what is missing", () => {
    const row = serviceHealth(input({ sender: "invalid", senderReason: "SMTP is partly configured: NORTHLIGHT_SMTP_PASS unset" })).rows[1]!;
    expect(row.status).toBe("problem");
    expect(row.summary).toContain("NORTHLIGHT_SMTP_PASS unset");
  });

  it("lists every visitor form with what it does now; the quote form is marked unavailable, not a problem, while it is inert", () => {
    const forms = customerForms(input());
    expect(forms.map((f) => f.name)).toEqual([
      "Request your site",
      "Landing waitlist form",
      "Quote request form",
      "Claim sign-in form",
      "Take-down request",
      "Sample site forms",
      "Directory search",
    ]);
    const quote = forms.find((f) => f.name === "Quote request form")!;
    expect(quote.delivery).toBe("unavailable_marked");
    expect(quote.detail).toContain("not taking requests right now");
    expect(quote.detail).toContain("LEAD_CAPTURE_LIVE");
    expect(forms.find((f) => f.name === "Landing waitlist form")!.delivery).toBe("hidden");
    expect(forms.find((f) => f.name === "Directory search")!.delivery).toBe("hidden");
    expect(serviceHealth(input()).rows[2]!.status).toBe("ok");
    expect(serviceHealth(input()).rows[2]!.summary).toBe("3 deliver, 2 marked unavailable on their page, 2 not shown.");
  });

  it("the claim form with no sender is shown but does not deliver: a problem", () => {
    const row = serviceHealth(input({ sender: "none" })).rows[2]!;
    expect(row.status).toBe("problem");
    expect(row.summary).toContain("Claim sign-in form: shown but does not deliver");
  });
});

describe("senderKindOf", () => {
  it("follows the selector: complete SMTP, invalid, none on postgres, the dev outbox otherwise", () => {
    const smtp = {
      NORTHLIGHT_SMTP_HOST: "smtp.example.test",
      NORTHLIGHT_SMTP_PORT: "465",
      NORTHLIGHT_SMTP_SECURE: "true",
      NORTHLIGHT_SMTP_USER: "mail@example.test",
      NORTHLIGHT_SMTP_PASS: "x".repeat(16),
      NORTHLIGHT_SMTP_FROM: "mail@example.test",
    };
    expect(senderKindOf(smtp, "postgres").kind).toBe("smtp");
    expect(senderKindOf({ NORTHLIGHT_SMTP_HOST: "smtp.example.test" }, "postgres")).toMatchObject({ kind: "invalid", reason: expect.stringContaining("partly") });
    expect(senderKindOf({}, "postgres").kind).toBe("none");
    expect(senderKindOf({}, "files").kind).toBe("dev_outbox");
  });

  it("follows the provider switch (issue #83): resend with a key is resend; the key alone changes nothing; a broken switch is invalid", () => {
    const key = "re_test_fake_key_not_real_0000";
    expect(senderKindOf({ TRANSACTIONAL_EMAIL_PROVIDER: "resend", RESEND_API_KEY: key }, "postgres").kind).toBe("resend");
    expect(senderKindOf({ RESEND_API_KEY: key }, "postgres").kind).toBe("none");
    expect(senderKindOf({ TRANSACTIONAL_EMAIL_PROVIDER: "resend" }, "postgres")).toMatchObject({ kind: "invalid", reason: expect.stringContaining("RESEND_API_KEY is unset") });
    expect(senderKindOf({ TRANSACTIONAL_EMAIL_PROVIDER: "resend", RESEND_API_KEY: "nope" }, "files").kind).toBe("invalid");
    expect(senderKindOf({ TRANSACTIONAL_EMAIL_PROVIDER: "postmark" }, "files").kind).toBe("invalid");
    const health = serviceHealth({ ...healthInputFromEnv({}, "postgres"), sender: "resend" });
    expect(health.rows.find((r) => r.id === "email")).toMatchObject({ status: "ok", summary: expect.stringContaining("Resend") });
    for (const sender of ["resend", "smtp"] as const) {
      expect(customerForms({ ...healthInputFromEnv({}, "postgres"), sender }).find((f) => f.name === "Claim sign-in form")?.delivery).toBe("delivers");
    }
  });
});
