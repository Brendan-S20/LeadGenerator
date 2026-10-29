import { describe, expect, it } from "vitest";
import { generationBanner } from "./generation-banners";

describe("the regenerate result line (#114)", () => {
  it("a fixture replay that came out identical is refused, names the live model variables, and says the attempt is recorded", () => {
    const line = generationBanner({ gen: "refused_fixture_replay_unchanged" });
    expect(line).toMatch(/^Refused: this regenerate ran on the fixture replay channel/);
    expect(line).toContain("ANTHROPIC_API_KEY, MODEL_PLAN and MODEL_WRITE");
    expect(line).toContain("The live site was not changed");
    expect(line).toContain("recorded below");
    expect(line).not.toContain("nothing was spent");
  });

  it("an identical candidate on any other channel keeps its discard line", () => {
    expect(generationBanner({ gen: "discarded_unchanged", spent: "0.4500" })).toBe(
      "The new version came out identical to the live site, so nothing was swapped and no one was told. Spent $0.45 on the model call.",
    );
  });
});
