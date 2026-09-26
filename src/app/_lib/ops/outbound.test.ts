import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { collectOutboundStats } from "./outbound";

/**
 * The outbound figures the dashboard shows. Files mode: the fake outbound
 * outbox is a count of files, the suppression list a count of event files.
 * Postgres mode's suppression figure comes from the table's `count()`, injected
 * here so this stays a files-mode unit test.
 */

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "northlight-outbound-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function outboundFile(name: string): void {
  const outboxDir = join(dir, "outbound-outbox");
  mkdirSync(outboxDir, { recursive: true });
  writeFileSync(join(outboxDir, name), JSON.stringify({ marker: "TEST" }), "utf8");
}

function suppressionEvent(hash: string, id: string): void {
  const d = join(dir, "suppression", hash);
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, `2026-09-22T10-00-00-000Z-${id}.json`), "{}", "utf8");
}

describe("collectOutboundStats (files mode)", () => {
  it("counts zero of both on an empty machine, and never touches storeDb", async () => {
    const stats = await collectOutboundStats({
      backend: "files",
      outboundOutboxDir: join(dir, "outbound-outbox"),
      suppressionRoot: { suppressionRoot: join(dir, "suppression") },
    });
    expect(stats).toEqual({ backend: "files", sentTest: 0, suppressed: 0 });
  });

  it("counts outbound outbox files as sent, and suppression event files as suppressed", async () => {
    outboundFile("a.json");
    outboundFile("b.json");
    suppressionEvent("aaaa", "11111111-1111-4111-8111-111111111111");
    suppressionEvent("bbbb", "22222222-2222-4222-8222-222222222222");
    suppressionEvent("bbbb", "33333333-3333-4333-8333-333333333333");

    const stats = await collectOutboundStats({
      backend: "files",
      outboundOutboxDir: join(dir, "outbound-outbox"),
      suppressionRoot: { suppressionRoot: join(dir, "suppression") },
    });
    expect(stats.sentTest).toBe(2);
    expect(stats.suppressed).toBe(3);
  });
});

describe("collectOutboundStats (postgres mode)", () => {
  it("takes the suppression figure from the injected table count, not the files", async () => {
    outboundFile("a.json");
    const stats = await collectOutboundStats({
      backend: "postgres",
      outboundOutboxDir: join(dir, "outbound-outbox"),
      suppressionCount: () => Promise.resolve(7),
    });
    expect(stats).toEqual({ backend: "postgres", sentTest: 1, suppressed: 7 });
  });
});
