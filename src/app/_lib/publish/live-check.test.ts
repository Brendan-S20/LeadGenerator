import { describe, expect, it } from "vitest";
import { checkLiveUrl } from "./live-check";
import { publishingBanner } from "@/app/control/ops/prospects/[slug]/publishing-copy";

const reply = (status: number) => async () => ({ status });

describe("checkLiveUrl (issue #41)", () => {
  it("200 is ok, and the read is one anonymous GET that does not follow redirects", async () => {
    const seen: { url: string; init: RequestInit }[] = [];
    const out = await checkLiveUrl("acme-roofing", { fetch: async (url, init) => (seen.push({ url, init }), { status: 200 }) });
    expect(out).toBe("ok");
    expect(seen).toHaveLength(1);
    const first = seen[0]!;
    expect(first.url).toBe("https://acme-roofing.customerready.app/");
    expect(first.init).toMatchObject({ method: "GET", redirect: "manual" });
    expect(first.init.headers).toBeUndefined();
  });
  it("a redirect means the share-token gate is still up", async () => {
    expect(await checkLiveUrl("acme-roofing", { fetch: reply(307) })).toBe("gated");
  });
  it("404 and 503 are not_200", async () => {
    expect(await checkLiveUrl("acme-roofing", { fetch: reply(404) })).toBe("not_200");
    expect(await checkLiveUrl("acme-roofing", { fetch: reply(503) })).toBe("not_200");
  });
  it("a network failure is unreachable, never a throw", async () => {
    expect(await checkLiveUrl("acme-roofing", { fetch: async () => { throw new Error("dns"); } })).toBe("unreachable");
  });
  it("a slug that is not a slug is never fetched", async () => {
    let called = false;
    expect(await checkLiveUrl("../evil@host", { fetch: async () => ((called = true), { status: 200 }) })).toBe("unreachable");
    expect(called).toBe(false);
  });
});

describe("publishingBanner with the live check", () => {
  it("is the plain published line when no live flag rides", () => {
    expect(publishingBanner("published_owner")).toBe("Published through the owner's review. It serves on its public address.");
  });
  it("appends the warning for a gated, not_200 or unreachable address", () => {
    for (const live of ["gated", "not_200", "unreachable"]) {
      expect(publishingBanner("published_owner", undefined, live)).toMatch(/^Published through the owner's review\. It serves on its public address\. .+ before telling the owner it is live\.$/);
    }
  });
  it("ignores an unknown flag and never decorates a refusal", () => {
    expect(publishingBanner("published_owner", undefined, "bogus")).toBe("Published through the owner's review. It serves on its public address.");
    expect(publishingBanner("refused_review_needed", undefined, "gated")).toBe("Not published. The owner has not reviewed the pages.");
  });
  it("reads only a table's own lines: a crafted query never prints an inherited property (#41 review)", () => {
    const plain = "Published through the owner's review. It serves on its public address.";
    for (const key of ["constructor", "__proto__", "toString", "hasOwnProperty"]) {
      expect(publishingBanner("published_owner", undefined, key), key).toBe(plain);
      expect(publishingBanner(key), key).toBeNull();
      expect(publishingBanner(`refused_${key}`), key).toBeNull();
    }
  });
});
