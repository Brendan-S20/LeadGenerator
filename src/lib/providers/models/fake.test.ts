import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeModelProvider } from "./fake";

const FIXTURE = join(process.cwd(), "src", "lib", "pipeline", "__fixtures__", "vandenberg-roofing");

/* One provider instance may serve a whole process (generate-on-request keeps
   it registered for the server's lifetime), so replay must survive more than
   one full generation. The 2026-09-21-d verification found the page cursor
   never reset, crashing the second site a process ever generated. */
describe("fakeModelProvider replays more than one generation per instance", () => {
  it("serves two full plan-then-pages runs back to back", async () => {
    const provider = fakeModelProvider(FIXTURE);
    const passthrough = (raw: unknown) => raw as { pages: Array<{ path: string }> };

    for (let run = 0; run < 2; run += 1) {
      const plan = await provider.structured({ stage: "plan", system: "", user: "", parse: passthrough });
      const pageCount = plan.value.pages.length;
      expect(pageCount).toBeGreaterThan(0);
      for (let i = 0; i < pageCount; i += 1) {
        const page = await provider.structured({ stage: "write", system: "", user: "", parse: (raw) => raw });
        expect(page.value).toBeTruthy();
      }
    }
  });
});
