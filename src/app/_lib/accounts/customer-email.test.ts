import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { customerEmailSender, sendCustomerEmail } from "./customer-email";

/**
 * Customer mail goes through `transactionalEmailFromEnv`, never a registry
 * fake (security review 2026-09-28, M2).
 */
describe("customerEmailSender", () => {
  it("is null in postgres mode with no SMTP: no pretend send where real customers live", () => {
    expect(customerEmailSender({ DATA_BACKEND: "postgres" })).toBeNull();
  });

  it("is null for a partial SMTP config, in either backend", () => {
    expect(customerEmailSender({ DATA_BACKEND: "files", NORTHLIGHT_SMTP_HOST: "smtp.example.com" })).toBeNull();
  });

  it("is the outbox fake in files mode with no SMTP", () => {
    const sender = customerEmailSender({ DATA_BACKEND: "files" });
    expect(sender).not.toBeNull();
    expect((sender as { kind?: string }).kind).toBe("transactional");
  });

  it("sendCustomerEmail refuses by name with no sender", async () => {
    expect(await sendCustomerEmail("a-real-roofer", {} as never, null)).toEqual({ ok: false, reason: "email_unavailable" });
  });
});

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

describe("no customer mail reads the provider registry's email slot", () => {
  it("nothing under src/app sends through providers().email", () => {
    const offenders = sources(join(process.cwd(), "src/app")).filter((file) => /providers\(\)\.email!?\.send\(/.test(readFileSync(file, "utf8")));
    expect(offenders).toEqual([]);
  });
});
