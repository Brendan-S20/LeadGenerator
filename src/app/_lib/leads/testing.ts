/**
 * Test fixtures for the lead modules. Not test code itself (no `.test.`), and
 * imported only by tests. Values are fake: a 40-character secret and a
 * complete-looking SMTP config that never connects.
 */
export const LIVE_TEST_ENV = {
  LEAD_FORM_ENABLED: "true",
  LEAD_FORM_SECRET: "k".repeat(40),
  NORTHLIGHT_SMTP_HOST: "smtp.example.com",
  NORTHLIGHT_SMTP_PORT: "465",
  NORTHLIGHT_SMTP_USER: "notices@example.com",
  NORTHLIGHT_SMTP_PASS: "not-a-real-password",
  NORTHLIGHT_SMTP_FROM: "notices@example.com",
} as const;
