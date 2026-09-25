import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { fakeDb } from "@/lib/providers/db";
import { setStoreDbForTests } from "@/app/_lib/data-backend";
import { memoryBytesStore, memoryStockTables, pexelsDouble } from "@/app/_lib/media/testing";
import { approveStockPhotos, fetchStockCandidates } from "@/app/_lib/media/stock-store";
import { loadStockLibraryForOps } from "./stock";

afterEach(() => setStoreDbForTests(null));

describe("loadStockLibraryForOps", () => {
  it("files mode says the library is database only, and reads nothing", async () => {
    const view = await loadStockLibraryForOps({ backend: "files" });
    expect(view.state).toBe("files");
    expect(view.providerLink).toEqual({ label: "Photos provided by Pexels", url: "https://www.pexels.com" });
  });

  it("postgres mode reads the db provider's stock tables (wave 2b)", async () => {
    setStoreDbForTests(fakeDb());
    const view = await loadStockLibraryForOps({ backend: "postgres" });
    expect(view.state).toBe("ready");
    if (view.state === "ready") expect(view.total).toBe(0);
  });

  it("postgres mode against a db without the stock tables names the join point instead of failing", async () => {
    setStoreDbForTests({ ...fakeDb(), stockMedia: undefined } as never);
    const view = await loadStockLibraryForOps({ backend: "postgres" });
    expect(view.state).toBe("not_wired");
    if (view.state === "not_wired") expect(view.reason).toContain("stockPhotos");
  });

  it("groups photos by pack and allowlisted subject with the reject-if notes, and counts statuses", async () => {
    const tables = memoryStockTables();
    await fetchStockCandidates(
      { pack: "medical_dental", subjectId: "pastel-sky" },
      { tables, bytes: memoryBytesStore(), provider: pexelsDouble(), env: { NODE_ENV: "production" } },
    );
    const [first] = await tables.stockPhotos.listAll();
    await approveStockPhotos([first!.id], { operator: "Brendan Operator", attest: true }, { tables });
    // A row whose subject later left the allowlist.
    const stale = { ...first!, id: "9a9a9a9a-9a9a-4a9a-8a9a-9a9a9a9a9a9a", subjectId: "retired-subject", providerPhotoId: "1" };
    tables.photos.set(stale.id, stale);

    const view = await loadStockLibraryForOps({ tables });
    expect(view.state).toBe("ready");
    if (view.state !== "ready") return;
    expect(view.total).toBe(4);
    expect(view.counts).toEqual({ pending: 3, approved: 1, rejected: 0, withdrawn: 0 });
    const medical = view.packs.find((p) => p.pack === "medical_dental")!;
    expect(medical.examples).toContain("Dermatology");
    const sky = medical.subjects.find((s) => s.id === "pastel-sky")!;
    expect(sky.photos).toHaveLength(3);
    expect(sky.rejectIf).toContain("A person or silhouette");
    expect(sky.query).toBe("pastel sky clouds");
    // Deferred subjects are not listed: they cannot be fetched for the live kind.
    expect(medical.subjects.map((s) => s.id)).not.toContain("white-linen");
    expect(view.offList.map((r) => r.id)).toEqual([stale.id]);
  });
});

describe("/ops/stock is a reader (INV-28 clause 5: approval is CLI-only)", () => {
  const page = readFileSync(join(process.cwd(), "src/app/control/ops/stock/page.tsx"), "utf8");

  it("carries no write control of any kind", () => {
    for (const marker of ["<form", "<button", "<input", "formAction", "use server", "onClick", "method=", "fetch("]) {
      expect(page, marker).not.toContain(marker);
    }
  });

  it("gates first, and shows the prominent Pexels link and the per-photo Pexels page", () => {
    const body = page.slice(page.indexOf("export default async function"));
    expect(body.split("\n")[1]?.trim()).toBe("await requireOperator();");
    expect(page).toContain("view.providerLink.url");
    expect(page).toContain("photo.providerPageUrl");
    expect(page).toContain("subject.rejectIf");
  });
});
