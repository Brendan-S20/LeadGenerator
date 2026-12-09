import { describe, expect, it } from "vitest";
import { keywordOf } from "./keywords";

// Phones autocorrect quotes to curly ones and three dots to "…". A customer
// or owner who sends “Stop” or Stop… means STOP, the same as "Stop" or Stop...
describe("keywordOf reads curly quotes and the ellipsis character like their plain forms", () => {
  it("STOP inside curly double or single quotes, or ending in …, is STOP", () => {
    for (const body of ["“Stop”", "‘stop’", "Stop…", "…STOP", " “Quit”. ", "‘Unsubscribe’!", "«stop»"]) {
      expect(keywordOf(body), body).toBe("stop");
    }
  });

  it("START and HELP are read the same way", () => {
    expect(keywordOf("“Start”")).toBe("start");
    expect(keywordOf("Help…")).toBe("help");
  });

  it("a sentence is still a message, curly quotes or not", () => {
    for (const body of ["“Stop by at 3”", "Stop… by at 3", "don’t stop", "“St’op”"]) {
      expect(keywordOf(body), body).toBeNull();
    }
  });
});
