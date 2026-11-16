import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DESTINATIONS, destinationById, destinationOf, MOVED, movedTo, navPages, pageOf, visiblePages } from "./ops-nav";

/**
 * Issue #169: six destinations, every old /ops URL still answering. The
 * tree is read so the model cannot drift from the files: a moved path
 * without its stub, a listed page without a file, or a page nobody lists
 * all fail here.
 */

const OPS = join(dirname(fileURLToPath(import.meta.url)), "..");

function pageFileFor(href: string): string {
  return join(OPS, href.replace(/^\/ops\/?/, ""), "page.tsx");
}

/** Every top-level and second-level page directory under /ops with no dynamic segment, as browser paths. */
function staticPagePaths(): string[] {
  const out: string[] = [];
  const walk = (dir: string, path: string, depth: number) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (!statSync(full).isDirectory() || name.startsWith("_") || name.startsWith("[") || name === "act" || name === "enter" || name === "sign-out") continue;
      const here = `${path}/${name}`;
      if (existsSync(join(full, "page.tsx"))) out.push(here);
      if (depth < 2) walk(full, here, depth + 1);
    }
  };
  walk(OPS, "/ops", 0);
  return out.sort();
}

describe("the six destinations", () => {
  it("are the issue's six, in its order, each with a job and a first page at its own address", () => {
    expect(DESTINATIONS.map((d) => [d.id, d.label])).toEqual([
      ["home", "Home"],
      ["requests", "Requests"],
      ["businesses", "Businesses"],
      ["work", "Work queue"],
      ["media", "Media"],
      ["settings", "Settings"],
    ]);
    for (const d of DESTINATIONS) {
      expect(d.job.length, d.id).toBeGreaterThan(0);
      expect(d.pages[0]?.href, d.id).toBe(d.href);
    }
  });

  it("has a page file for every destination and every listed sub-page", () => {
    for (const p of DESTINATIONS.flatMap((d) => d.pages)) expect(existsSync(pageFileFor(p.href)), p.href).toBe(true);
  });

  it("lists a flagged page only while its flag is on, so an unavailable feature is not in navigation", () => {
    const off = navPages({ gbp: false, shop: false }).map((p) => p.href);
    expect(off).not.toContain("/ops/gbp");
    expect(off).not.toContain("/ops/shop");
    expect(off).not.toContain("/ops/shop/catalog");
    const on = navPages({ gbp: true, shop: true }).map((p) => p.href);
    expect(on).toEqual(expect.arrayContaining(["/ops/gbp", "/ops/shop", "/ops/shop/catalog"]));
    expect(visiblePages(destinationById("businesses"), { gbp: false, shop: false }).map((p) => p.label)).toEqual([
      "All businesses",
      "Subscriptions",
      "Domains",
      "Command",
      "Offers",
    ]);
  });
});

describe("every old /ops URL still answers", () => {
  it("has a redirect stub at every moved path that names that path, and a page at every target", () => {
    for (const [old, target] of Object.entries(MOVED)) {
      const stub = pageFileFor(old);
      expect(existsSync(stub), old).toBe(true);
      const source = readFileSync(stub, "utf8");
      expect(source, old).toContain(`movedTo("${old}"`);
      expect(source, old).toContain("await requireOperator()");
      expect(existsSync(pageFileFor(target)), target).toBe(true);
    }
  });

  it("leaves no static page directory unlisted: each is a destination page, a sub-page, a moved path, or a confirm step under a tab", () => {
    const listed = new Set([...DESTINATIONS.flatMap((d) => d.pages.map((p) => p.href)), ...Object.keys(MOVED)]);
    const orphans = staticPagePaths().filter((path) => !listed.has(path) && pageOf(path) === null);
    expect(orphans).toEqual([]);
  });

  it("sends a moved path to its destination with the query string intact", () => {
    expect(movedTo("/ops/prospects")).toBe("/ops/businesses");
    expect(movedTo("/ops/prospects", { status: "outreach" })).toBe("/ops/businesses?status=outreach");
    expect(movedTo("/ops/subscriptions", { life: "paused", slug: "a-b", audit: ["failed"], nothing: undefined })).toBe(
      "/ops/businesses/subscriptions?life=paused&slug=a-b&audit=failed",
    );
    expect(() => movedTo("/ops/nowhere")).toThrow();
  });

  it("places a record, a confirm step and a moved path under the right destination and tab", () => {
    expect(pageOf("/ops/prospects/acme-roofing")).toMatchObject({ destination: { id: "businesses" }, page: { label: "All businesses" } });
    expect(pageOf("/ops/stock/confirm?action=reject")).toMatchObject({ destination: { id: "media" }, page: { label: "Stock" } });
    expect(pageOf("/ops/subscriptions/confirm")).toMatchObject({ destination: { id: "businesses" }, page: { label: "Subscriptions" } });
    expect(pageOf("/ops/indexing/acme-roofing")).toMatchObject({ destination: { id: "work" }, page: { label: "Indexing" } });
    expect(pageOf("/ops/generation/confirm")).toMatchObject({ destination: { id: "businesses" }, page: { label: "All businesses" } });
    expect(destinationOf("/ops/change-requests")?.id).toBe("work");
    expect(destinationOf("/ops")?.id).toBe("home");
    expect(destinationOf("/ops/nowhere")).toBeNull();
  });
});
