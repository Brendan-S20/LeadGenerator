import { describe, expect, it } from "vitest";
import { z } from "zod";
import { anthropicModelProvider, extractJson, isStructuredUnsupported, isToolsUnsupported, maxTokensFor, ModelReplySchemaError, toolInstruction, WRITE_MAX_TOKENS } from "./anthropic";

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

  it("throws a clear error, naming the stage and the first 200 chars, for a non-JSON reply (no schema: one call, no retry)", async () => {
    const reply = "I'm sorry, I can't produce that plan. ".repeat(10);
    const { sent, fetchImpl } = fakeFetch(reply);
    const provider = anthropicModelProvider({ apiKey: "test-key", fetchImpl });
    const call = withModels(() => provider.structured({ stage: "plan", system: "s", user: "u", parse: passthrough }));
    await expect(call).rejects.toThrow(/^Stage plan returned unparseable JSON\. First 200 chars: I'm sorry/);
    await expect(call).rejects.toThrow(reply.slice(0, 200));
    expect(sent).toHaveLength(1);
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

// ------------------------------------------------------------ request shapes, retry and degradation

type Block = Record<string, unknown>;
interface Body {
  model: string;
  system: Array<{ text: string }>;
  tools?: Array<{ name: string; input_schema: Record<string, unknown> }>;
  tool_choice?: { type: string; name?: string };
  output_config?: { format: { type: string; schema: Record<string, unknown> } };
  messages: Array<{ role: string; content: string | Block[] }>;
}

const modeOf = (b: Body): "structured" | "tool" | "text" => (b.output_config ? "structured" : b.tools ? "tool" : "text");

/**
 * A fake Messages API. `refuse` lists the request shapes this "model" rejects
 * with the production 400s; every accepted call is answered with the next of
 * `replies`, as a tool call when tools were offered (unless the reply is
 * marked `asText`), else as a text block, with a thinking block ahead of it as
 * a thinking model sends.
 */
function api(replies: Array<unknown | { asText: string }>, refuse: Array<"structured" | "tool"> = []) {
  const sent: Body[] = [];
  let answered = 0;
  const fetchImpl = (async (_url: unknown, init?: { body?: unknown }) => {
    const body = JSON.parse(String(init?.body)) as Body;
    sent.push(body);
    const mode = modeOf(body);
    if (mode === "tool" && refuse.includes("tool")) {
      return new Response('{"type":"error","error":{"type":"invalid_request_error","message":"tool_choice: type \\"tool\\" and \\"any\\" are not supported for this model."}}', { status: 400 });
    }
    if (mode === "structured" && refuse.includes("structured")) {
      return new Response('{"type":"error","error":{"type":"invalid_request_error","message":"output_config.format: structured outputs are not supported for this model."}}', { status: 400 });
    }
    const reply = replies[answered];
    answered += 1;
    const asText = typeof reply === "object" && reply !== null && "asText" in reply ? (reply as { asText: string }).asText : null;
    const content: Block[] = [{ type: "thinking", thinking: "", signature: "sig" }];
    if (mode === "tool" && asText === null) content.push({ type: "tool_use", id: `toolu_${sent.length}`, name: body.tools![0]!.name, input: reply });
    else content.push({ type: "text", text: asText ?? JSON.stringify(reply) });
    return new Response(JSON.stringify({ content, usage: { input_tokens: 10, output_tokens: 5 }, stop_reason: "end_turn" }), { status: 200 });
  }) as typeof fetch;
  return { sent, fetchImpl };
}

const Shape = z.object({
  tone: z.enum(["plain", "formal"]),
  label: z.string().min(1).max(20),
  pages: z.array(z.object({ path: z.string() })).min(1),
});
const GOOD = { tone: "plain", label: "Home", pages: [{ path: "/" }] };
const run = (provider: ReturnType<typeof anthropicModelProvider>, stage: "plan" | "write" = "plan") =>
  withModels(() => provider.structured({ stage, system: "s", user: "the brief", parse: (r) => Shape.parse(r), schema: Shape }));

describe("no request ever forces tool_choice", () => {
  it("on every path, over every stage, tool_choice is absent or auto", async () => {
    for (const refuse of [[], ["structured"], ["structured", "tool"]] as Array<Array<"structured" | "tool">>) {
      for (const stage of ["plan", "write"] as const) {
        const { sent, fetchImpl } = api([GOOD, GOOD], refuse);
        await run(anthropicModelProvider({ apiKey: "k", fetchImpl }), stage);
        for (const body of sent) {
          expect(["auto", undefined]).toContain(body.tool_choice?.type);
          expect(body.messages.at(-1)?.role).toBe("user");
          expect(body).not.toHaveProperty("thinking");
          expect(body).not.toHaveProperty("temperature");
        }
      }
    }
  });

  it("a model flagged as refusing structured outputs is never sent output_config, and its tool request is auto", async () => {
    const { sent, fetchImpl } = api([GOOD]);
    const provider = anthropicModelProvider({ apiKey: "k", fetchImpl, knownUnsupported: { "test-plan-model": ["structured"] } });
    expect((await run(provider)).value).toEqual(GOOD);
    expect(sent).toHaveLength(1);
    expect(sent[0]).not.toHaveProperty("output_config");
    expect(sent[0]!.tool_choice).toEqual({ type: "auto" });
    expect(sent[0]!.system.at(-1)!.text).toBe(toolInstruction("submit_plan"));
  });
});

describe("structured outputs first", () => {
  it("sends output_config.format json_schema with the zod-derived schema, closed and without unsupported constraints", async () => {
    const { sent, fetchImpl } = api([GOOD]);
    expect((await run(anthropicModelProvider({ apiKey: "k", fetchImpl }))).value).toEqual(GOOD);
    expect(sent).toHaveLength(1);
    const body = sent[0]!;
    expect(body).not.toHaveProperty("tools");
    expect(body).not.toHaveProperty("tool_choice");
    expect(body.output_config?.format.type).toBe("json_schema");
    const schema = body.output_config!.format.schema as { additionalProperties: boolean; properties: Record<string, Record<string, unknown>>; required: string[] };
    expect(schema.additionalProperties).toBe(false);
    expect(schema.properties.tone!.enum).toEqual(["plain", "formal"]);
    expect(schema.properties.label).toEqual({ type: "string" });
    expect(schema.required).toEqual(expect.arrayContaining(["tone", "label", "pages"]));
    expect(body.messages).toEqual([{ role: "user", content: "the brief" }]);
  });

  it("a zod constraint structured outputs cannot express is still enforced by parse, with the one retry", async () => {
    const { sent, fetchImpl } = api([{ ...GOOD, label: "x".repeat(30) }, GOOD]);
    expect((await run(anthropicModelProvider({ apiKey: "k", fetchImpl }))).value).toEqual(GOOD);
    expect(sent).toHaveLength(2);
    const retry = sent[1]!;
    expect(retry.output_config).toBeDefined();
    expect(retry.messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    // The model's own reply is replayed unchanged, thinking block included.
    expect((retry.messages[1]!.content as Block[])[0]).toMatchObject({ type: "thinking", signature: "sig" });
    expect(String(retry.messages[2]!.content)).toContain("label: String must contain at most 20 character(s)");
  });
});

describe("graceful degradation on an unsupported-feature 400", () => {
  it("structured refused: the same call goes as an auto tool, which is remembered for the model", async () => {
    const { sent, fetchImpl } = api([GOOD, GOOD], ["structured"]);
    const provider = anthropicModelProvider({ apiKey: "k", fetchImpl });
    expect((await run(provider)).value).toEqual(GOOD);
    expect(sent.map(modeOf)).toEqual(["structured", "tool"]);
    expect(provider.refused.get("test-plan-model")).toEqual(new Set(["structured"]));
    // The next call skips the refused shape: no second refused request.
    await run(provider);
    expect(sent.map(modeOf)).toEqual(["structured", "tool", "tool"]);
  });

  it("structured and tools refused: the schema goes as text and the text reply parses", async () => {
    const { sent, fetchImpl } = api([{ asText: "Here it is:\n```json\n" + JSON.stringify(GOOD) + "\n```" }], ["structured", "tool"]);
    const provider = anthropicModelProvider({ apiKey: "k", fetchImpl });
    expect((await run(provider)).value).toEqual(GOOD);
    expect(sent.map(modeOf)).toEqual(["structured", "tool", "text"]);
    const text = String(sent[2]!.messages[0]!.content);
    expect(text.startsWith("the brief")).toBe(true);
    expect(text).toContain("RESPONSE SCHEMA");
    expect(text).toContain('"enum":["plain","formal"]');
  });

  it("an auto tool reply that answers in text instead of calling the tool parses from the text", async () => {
    const { sent, fetchImpl } = api([{ asText: JSON.stringify(GOOD) }], ["structured"]);
    expect((await run(anthropicModelProvider({ apiKey: "k", fetchImpl }))).value).toEqual(GOOD);
    expect(sent.map(modeOf)).toEqual(["structured", "tool"]);
  });

  it("a 400 that is not a mode refusal is not degraded: it is a generation error", async () => {
    const fetchImpl = (async () => new Response('{"type":"error","error":{"type":"invalid_request_error","message":"prompt is too long"}}', { status: 400 })) as typeof fetch;
    await expect(run(anthropicModelProvider({ apiKey: "k", fetchImpl }))).rejects.toThrow(/^Model call failed for stage plan: 400 .*prompt is too long/);
  });

  it("isToolsUnsupported and isStructuredUnsupported read the production bodies", () => {
    expect(isToolsUnsupported(400, 'tool_choice: type "tool" and "any" are not supported for this model.')).toBe(true);
    expect(isToolsUnsupported(400, "prompt is too long")).toBe(false);
    expect(isToolsUnsupported(500, 'tool_choice ... not supported for this model')).toBe(false);
    expect(isStructuredUnsupported(400, "output_config.format is not supported")).toBe(true);
    expect(isStructuredUnsupported(400, "prompt is too long: schema")).toBe(false);
  });
});

describe("the auto tool path", () => {
  const toolOnly = { "test-plan-model": ["structured"], "test-write-model": ["structured"] } as const;

  it("retries once with the zod issues as an error tool_result and returns the corrected value", async () => {
    const { sent, fetchImpl } = api([{ tone: "plain", pages: [{}] }, GOOD]);
    const result = await run(anthropicModelProvider({ apiKey: "k", fetchImpl, knownUnsupported: toolOnly }), "write");
    expect(result.value).toEqual(GOOD);
    const retry = sent[1]!.messages;
    expect(retry.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    const toolResult = (retry[2]!.content as Block[])[0]!;
    expect(toolResult).toMatchObject({ type: "tool_result", tool_use_id: "toolu_1", is_error: true });
    expect(String(toolResult.content)).toContain("label: Required");
    expect(String(toolResult.content)).toContain("pages.0.path: Required");
  });

  it("allows exactly one retry: a second failure throws ModelReplySchemaError with the issues and the reply's start", async () => {
    const { sent, fetchImpl } = api([{ pages: [] }, { tone: "loud", label: "a", pages: [] }, GOOD]);
    const call = run(anthropicModelProvider({ apiKey: "k", fetchImpl, knownUnsupported: toolOnly }));
    await expect(call).rejects.toBeInstanceOf(ModelReplySchemaError);
    expect(sent).toHaveLength(2);
    await call.catch((err: Error) => {
      expect(err.message).toMatch(/^Stage plan reply failed the response schema after one retry\./);
      expect(err.message).toContain("tone: Invalid enum value");
      expect(err.message).toContain('Reply began: {"tone":"loud","label":"a","pages":[]}');
    });
  });

  it("does not retry an error that is not a schema failure", async () => {
    const { sent, fetchImpl } = api([GOOD]);
    const parse = () => {
      throw new Error("not a zod error");
    };
    const provider = anthropicModelProvider({ apiKey: "k", fetchImpl });
    await expect(withModels(() => provider.structured({ stage: "plan", system: "s", user: "u", parse, schema: Shape }))).rejects.toThrow("not a zod error");
    expect(sent).toHaveLength(1);
  });
});

describe("without a schema (the review-reply drafter)", () => {
  it("sends no tools and no output_config, and never retries", async () => {
    const { sent, fetchImpl } = fakeFetch('{"wrong":true}');
    const provider = anthropicModelProvider({ apiKey: "k", fetchImpl });
    await expect(withModels(() => provider.structured({ stage: "write", system: "s", user: "u", parse: (r) => Shape.parse(r) }))).rejects.toThrow();
    expect(sent).toHaveLength(1);
    expect(sent[0]).not.toHaveProperty("tools");
    expect(sent[0]).not.toHaveProperty("output_config");
  });
});

describe("max_tokens per stage", () => {
  it("WRITE requests carry WRITE_MAX_TOKENS (16000) on every path, retry included; PLAN keeps 4096", async () => {
    expect(WRITE_MAX_TOKENS).toBe(16000);
    for (const refuse of [[], ["structured"], ["structured", "tool"]] as Array<Array<"structured" | "tool">>) {
      const write = api([{ tone: "plain", pages: [] }, GOOD], refuse);
      await run(anthropicModelProvider({ apiKey: "k", fetchImpl: write.fetchImpl }), "write");
      expect(write.sent.length).toBeGreaterThan(1);
      for (const body of write.sent) expect((body as unknown as { max_tokens: number }).max_tokens).toBe(16000);

      const plan = api([GOOD], refuse);
      await run(anthropicModelProvider({ apiKey: "k", fetchImpl: plan.fetchImpl }), "plan");
      for (const body of plan.sent) expect((body as unknown as { max_tokens: number }).max_tokens).toBe(4096);
    }
  });

  it("dress shares the WRITE ceiling; plan, qa and refresh keep 4096", () => {
    expect(maxTokensFor("write")).toBe(16000);
    expect(maxTokensFor("dress")).toBe(16000);
    for (const stage of ["plan", "qa", "refresh"]) expect(maxTokensFor(stage)).toBe(4096);
  });
});
