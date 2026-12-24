import { describe, expect, it, vi } from "vitest";
import { memoryOutboxStore } from "@/app/_lib/owner-notices/outbox";
import { queuePosted } from "./recovery";

/** INV-2: every posted reply gets its own notice, and one post never gets two. */

const outbox = vi.hoisted(() => ({ store: null as unknown }));
vi.mock("@/app/_lib/owner-notices/wiring", async (original) => ({ ...(await original<object>()), appOutboxStore: () => outbox.store }));

describe("the posted reply notice", () => {
  it("is queued again for a second reply to the same review, and once for one post", async () => {
    const store = memoryOutboxStore();
    outbox.store = store;
    const first = new Date("2026-12-20T15:00:00Z");
    const second = new Date("2026-12-22T15:00:00Z");
    for (const at of [first, first, second]) expect(await queuePosted({}, "woodward-plumbing", "review-1", at)).toBeTruthy();
    expect(store.all()).toHaveLength(2);
  });
});
