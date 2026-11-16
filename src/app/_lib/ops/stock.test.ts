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

describe("/ops/stock write controls are gated on a write-capable session (INV-28 clause 5 amendment)", () => {
  // Issue #171: the page reads and gates; its markup moved to `stock-view.tsx`.
  // Both are scanned as one, so every property below still holds of what renders.
  const route = readFileSync(join(process.cwd(), "src/app/control/ops/media/page.tsx"), "utf8");
  const page = route + readFileSync(join(process.cwd(), "src/app/control/ops/media/stock-view.tsx"), "utf8");

  it("gates first, and shows the prominent Pexels link and the per-photo Pexels page", () => {
    const body = route.slice(route.indexOf("export default async function"));
    expect(body.split("\n")[1]?.trim()).toBe("await requireOperator();");
    expect(page).toContain("view.providerLink.url");
    expect(page).toContain("photo.providerPageUrl");
    expect(page).toContain("subject.rejectIf");
  });

  it("draws the write controls only behind the write-session gate", () => {
    // The controls exist now (slice 3), but only when currentWriteSession resolves
    // a live write-capable operator; a read-only session's `write` is null and the
    // decision is not rendered (`StockDecision` returns before any form).
    expect(page).toContain("currentWriteSession");
    expect(page).toContain("write={session && csrf ? { operator: session.operator, csrf } : null}");
    const decision = page.slice(page.indexOf("function StockDecision"));
    expect(decision.indexOf("if (!write)")).toBeGreaterThan(-1);
    expect(decision.indexOf("if (!write)")).toBeLessThan(decision.indexOf("<form"));
    // No client JavaScript and no server action: plain HTML POST forms only.
    for (const marker of ["use server", "onClick", "formAction", "fetch("]) {
      expect(page, marker).not.toContain(marker);
    }
  });

  it("every form posts only to the allowlisted write route, and the destructive verbs go through a confirm page", () => {
    const actions = [...page.matchAll(/\baction="([^"]*)"/g)].map((m) => m[1]);
    expect(actions.length).toBeGreaterThan(0);
    for (const target of actions) expect(target).toBe("/ops/stock/act");
    // Reject and withdraw are links to the confirm step, never a direct destructive POST from the list.
    expect(page).toContain("/ops/stock/confirm?action=reject");
    expect(page).toContain("/ops/stock/confirm?action=withdraw");
    // Approve carries the verbatim bound-3 attestation the row records.
    expect(page).toContain("stockAttestation(pack, write.operator.displayName, photo.altText)");
  });
});
