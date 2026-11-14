import { describe, expect, it } from "vitest";
import { anthropicModelProvider, extractJson } from "./anthropic";

/**
 * The live provider's request and parse, with no network: `fetchImpl` is a
 * fake that records each request body and answers with a canned reply.
 *
 * 2026-11-14: every generation failed at PLAN with a 400, "This model does not
 * support assistant message prefill. The conversation must end with a user
 * message." These tests hold the request to ending on the user turn, and hold
 * the parse to the replies a model gives without a prefilled brace.
 */

interface SentMessage {
  role: string;
  content: string;
}

interface SentBody {
  model: string;
  messages: SentMessage[];
}

function fakeFetch(replyText: string) {
  const sent: SentBody[] = [];
  const fetchImpl = (async (_url: unknown, init?: { body?: unknown }) => {
    sent.push(JSON.parse(String(init?.body)) as SentBody);
    return new Response(
      JSON.stringify({
        content: [{ type: "text", text: replyText }],
        usage: { input_tokens: 10, output_tokens: 5 },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;
  return { sent, fetchImpl };
}

async function withModels<T>(fn: () => Promise<T>): Promise<T> {
  const saved = { plan: process.env.MODEL_PLAN, write: process.env.MODEL_WRITE, refresh: process.env.MODEL_REFRESH };
  process.env.MODEL_PLAN = "test-plan-model";
  process.env.MODEL_WRITE = "test-write-model";
  process.env.MODEL_REFRESH = "test-refresh-model";
  try {
    return await fn();
  } finally {
    for (const [key, value] of [
      ["MODEL_PLAN", saved.plan],
      ["MODEL_WRITE", saved.write],
      ["MODEL_REFRESH", saved.refresh],
    ] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

const passthrough = (raw: unknown) => raw;

describe("the Anthropic request ends with a user message (no assistant prefill)", () => {
  for (const stage of ["plan", "write", "dress", "qa", "refresh"] as const) {
    it(`stage ${stage}`, async () => {
      const { sent, fetchImpl } = fakeFetch('{"ok":true}');
      const provider = anthropicModelProvider({ apiKey: "test-key", fetchImpl });
      const result = await withModels(() =>
        provider.structured({ stage, system: "sys", user: "the brief", parse: passthrough }),
      );
      expect(result.value).toEqual({ ok: true });
      expect(sent).toHaveLength(1);
      const messages = sent[0]!.messages;
      expect(messages.at(-1)?.role).toBe("user");
      expect(messages.some((m) => m.role === "assistant")).toBe(false);
      // The user's prompt is sent whole, followed by the JSON-only instruction.
      expect(messages.at(-1)?.content.startsWith("the brief")).toBe(true);
      expect(messages.at(-1)?.content).toMatch(/Reply with one JSON object and nothing else/);
    });
  }

  it("reads the model from the stage's env var and sends it unchanged", async () => {
    const { sent, fetchImpl } = fakeFetch("{}");
    const provider = anthropicModelProvider({ apiKey: "test-key", fetchImpl });
    await withModels(async () => {
      await provider.structured({ stage: "plan", system: "s", user: "u", parse: passthrough });
      await provider.structured({ stage: "write", system: "s", user: "u", parse: passthrough });
    });
    expect(sent.map((b) => b.model)).toEqual(["test-plan-model", "test-write-model"]);
  });

  it("does not prepend a brace to the reply", async () => {
    const { fetchImpl } = fakeFetch('{"pages":[1,2]}');
    const provider = anthropicModelProvider({ apiKey: "test-key", fetchImpl });
    const result = await withModels(() => provider.structured({ stage: "plan", system: "s", user: "u", parse: passthrough }));
    expect(result.value).toEqual({ pages: [1, 2] });
  });
});

describe("the tolerant parse", () => {
  it("parses a fenced ```json block", async () => {
    const { fetchImpl } = fakeFetch('```json\n{ "theme": "harbor", "pages": ["/"] }\n```');
    const provider = anthropicModelProvider({ apiKey: "test-key", fetchImpl });
    const result = await withModels(() => provider.structured({ stage: "plan", system: "s", user: "u", parse: passthrough }));
    expect(result.value).toEqual({ theme: "harbor", pages: ["/"] });
  });

  it("parses a bare ``` fence", () => {
    expect(extractJson("write", '```\n{"a":1}\n```')).toEqual({ a: 1 });
  });

  it("parses a reply with leading prose before the first brace", async () => {
    const { fetchImpl } = fakeFetch('Here is the plan you asked for:\n\n{"theme":"harbor"}');
    const provider = anthropicModelProvider({ apiKey: "test-key", fetchImpl });
    const result = await withModels(() => provider.structured({ stage: "write", system: "s", user: "u", parse: passthrough }));
    expect(result.value).toEqual({ theme: "harbor" });
  });

  it("parses a reply with trailing prose after the last brace", () => {
    expect(extractJson("plan", '{"a":{"b":2}}\n\nLet me know if you need changes.')).toEqual({ a: { b: 2 } });
  });

  it("leaves a backtick run inside a string value alone when the reply is a bare object", () => {
    expect(extractJson("write", '{"code":"```js\\nx\\n```"}')).toEqual({ code: "```js\nx\n```" });
  });

  it("throws a clear error, naming the stage and the first 200 chars, for a non-JSON reply", async () => {
    const reply = "I'm sorry, I can't produce that plan. ".repeat(10);
    const { fetchImpl } = fakeFetch(reply);
    const provider = anthropicModelProvider({ apiKey: "test-key", fetchImpl });
    const call = withModels(() => provider.structured({ stage: "plan", system: "s", user: "u", parse: passthrough }));
    await expect(call).rejects.toThrow(/^Stage plan returned unparseable JSON\. First 200 chars: I'm sorry/);
    await expect(call).rejects.toThrow(reply.slice(0, 200));
  });

  it("throws on a reply with a brace but no valid JSON", () => {
    expect(() => extractJson("qa", "Sure {not json at all}")).toThrow(/Stage qa returned unparseable JSON/);
  });

  it("still runs the schema contract: a parse that rejects the value throws", async () => {
    const { fetchImpl } = fakeFetch('{"wrong":true}');
    const provider = anthropicModelProvider({ apiKey: "test-key", fetchImpl });
    const parse = () => {
      throw new Error("schema rejected");
    };
    await expect(withModels(() => provider.structured({ stage: "plan", system: "s", user: "u", parse }))).rejects.toThrow(
      "schema rejected",
    );
  });
});

describe("a non-2xx reply", () => {
  it("throws with the stage and the status, so the generation records an error", async () => {
    const fetchImpl = (async () =>
      new Response('{"type":"error","error":{"type":"invalid_request_error"}}', { status: 400 })) as typeof fetch;
    const provider = anthropicModelProvider({ apiKey: "test-key", fetchImpl });
    await expect(withModels(() => provider.structured({ stage: "plan", system: "s", user: "u", parse: passthrough }))).rejects.toThrow(
      /^Model call failed for stage plan: 400/,
    );
  });
});
