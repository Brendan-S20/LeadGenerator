import type { ModelProvider } from "../types";
import { costOf, type Usage } from "./pricing";
import { toJsonSchema, toStructuredOutputSchema } from "./json-schema";

/**
 * The live model provider.
 *
 * Model choice is per stage and comes from the environment, because the right
 * model for PLAN is not the right model for the monthly refresh, and because
 * published rates move. See ADR-0005.
 *
 * The system prompt is sent with a cache breakpoint. That caching is the
 * difference between roughly eighteen cents and sixty cents for a five page
 * site, so it is not an optimization to add later.
 *
 * The request ends with the user turn. Current models reject an assistant
 * prefill with a 400 ("does not support assistant message prefill"), which
 * failed every stage on 2026-11-14 (#222).
 *
 * When the caller passes its zod `schema` (PLAN and WRITE do), the model is
 * given that schema, generated from the zod schema, in the best way it accepts:
 * structured outputs, else one tool with `tool_choice` auto, else as text
 * (`ShapeMode` below). `tool_choice` is never "tool" or "any": the production
 * model refuses both with a 400 (2026-11-14, after #223). A reply with no tool
 * call is parsed from its text. Without one, JSON comes from
 * an instruction on the user turn plus a tolerant parse (`extractJson`), parsed
 * once. `parse` is the contract either way. With a schema, a reply that fails
 * it is retried exactly once with the zod issues fed back; a second failure throws
 * `ModelReplySchemaError`, which the generation records as an error, never as
 * a QA gate failure. Found after #222: PLAN replies with no schema in front of
 * the model came back in the wrong shape (CR #66).
 */

const ENDPOINT = "https://api.anthropic.com/v1/messages";

const STAGE_MODEL_ENV: Record<string, string> = {
  plan: "MODEL_PLAN",
  write: "MODEL_WRITE",
  dress: "MODEL_WRITE",
  qa: "MODEL_PLAN",
  refresh: "MODEL_REFRESH",
};

/**
 * WRITE's output ceiling, for the stages that run on the WRITE path (write and
 * dress). The live probe (2026-11-14 5:41 PM ET, claude-sonnet-5-5) hit
 * `stop_reason: "max_tokens"` on a WRITE page at 4096: adaptive thinking runs
 * by default on that model and its tokens count against the limit (1574 of the
 * 4096). A higher ceiling bills nothing by itself; only tokens produced are
 * billed. Every other stage keeps 4096.
 */
export const WRITE_MAX_TOKENS = 16000;
const DEFAULT_MAX_TOKENS = 4096;

/** The max_tokens a stage's request carries. */
export function maxTokensFor(stage: string): number {
  return stage === "write" || stage === "dress" ? WRITE_MAX_TOKENS : DEFAULT_MAX_TOKENS;
}

/** Appended to the user turn so the reply is JSON with nothing around it. */
export const JSON_ONLY_INSTRUCTION =
  "Reply with one JSON object and nothing else. No preamble, no explanation, no code fence.";

/**
 * Turns a model reply into a parsed JSON value, tolerating the two ways a model
 * wraps JSON despite the instruction: a markdown code fence, and prose before
 * the first brace (or after the last one). Throws with the stage and the first
 * 200 characters when no JSON object can be read.
 */
export function extractJson(stage: string, text: string): unknown {
  let body = text.trim();
  // A bare object is parsed as is, so a backtick run inside a string value is
  // never mistaken for a fence.
  const fenced = body.startsWith("{")
    ? null
    : /```(?:json)?[ \t]*\r?\n?([\s\S]*?)```/i.exec(body);
  if (fenced?.[1] !== undefined) body = fenced[1].trim();

  const start = body.indexOf("{");
  if (start > 0) body = body.slice(start);

  try {
    return JSON.parse(body) as unknown;
  } catch {
    const end = body.lastIndexOf("}");
    if (start >= 0 && end > 0) {
      try {
        return JSON.parse(body.slice(0, end + 1)) as unknown;
      } catch {
        // fall through to the clear error below
      }
    }
    throw new Error(`Stage ${stage} returned unparseable JSON. First 200 chars: ${text.slice(0, 200)}`);
  }
}

/** At most this many Zod issues are fed back to the model or written to an error. */
const MAX_ISSUES = 20;

type ContentBlock =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: unknown }
  | { type: string; [key: string]: unknown };

interface MessagesResponse {
  content: ContentBlock[];
  usage: Usage;
  stop_reason?: string;
}

type Message = { role: "user" | "assistant"; content: string | ContentBlock[] | Array<Record<string, unknown>> };

/** True for a zod validation error, without depending on one zod instance. */
function isSchemaError(err: unknown): err is { issues: Array<{ path: Array<string | number>; message: string }> } {
  return (
    typeof err === "object" &&
    err !== null &&
    (err as { name?: unknown }).name === "ZodError" &&
    Array.isArray((err as { issues?: unknown }).issues)
  );
}

/** One line per issue, `path: message`, capped. */
export function formatIssues(issues: ReadonlyArray<{ path: ReadonlyArray<string | number>; message: string }>): string {
  const lines = issues.slice(0, MAX_ISSUES).map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`);
  if (issues.length > MAX_ISSUES) lines.push(`(and ${issues.length - MAX_ISSUES} more)`);
  return lines.join("\n");
}

/** The first 300 characters of what the model sent, for the recorded error. */
function excerptOf(raw: unknown, text: string): string {
  const shown = raw === undefined ? text : JSON.stringify(raw);
  return (shown ?? "").slice(0, 300);
}

/**
 * Thrown when the model's reply still fails the schema after the one retry.
 * The message carries the stage, the issues and the start of the reply, so the
 * recorded `last_error` is enough to debug from. It is a thrown error, so the
 * generation records it as an error, never as a QA gate failure.
 */
export class ModelReplySchemaError extends Error {
  constructor(
    readonly stage: string,
    readonly issues: string,
    readonly excerpt: string,
  ) {
    super(`Stage ${stage} reply failed the response schema after one retry.\nIssues:\n${issues}\nReply began: ${excerpt}`);
    this.name = "ModelReplySchemaError";
  }
}

/**
 * How a schema'd call asks for its shape, best first. Learned per model at
 * runtime: a model that refuses one with a 400 is asked the next way, and is
 * not asked the refused way again in this process.
 *
 *   structured: `output_config.format` json_schema (Anthropic structured
 *               outputs). The reply is a text block constrained to the schema.
 *   tool:       one tool whose input schema is the schema, `tool_choice` auto,
 *               plus a system line asking for the call.
 *   text:       the schema as text in the user turn, JSON-only instruction.
 *
 * `tool_choice` is never "tool" or "any": the production model refuses both
 * with a 400 (2026-11-14, sites row 11fdb533), as it refused an assistant
 * prefill (#222).
 */
export type ShapeMode = "structured" | "tool" | "text";
const MODE_ORDER: readonly ShapeMode[] = ["structured", "tool", "text"];

/** A request the model refused because it does not support the mode as sent. Caught inside the provider. */
class ModeUnsupportedError extends Error {
  constructor(
    readonly mode: ShapeMode,
    body: string,
  ) {
    super(body);
  }
}

/**
 * True for a 400 that refuses the tool request itself, such as
 * `tool_choice: type "tool" and "any" are not supported for this model`.
 * Read from the body text, because the API reports it only as an
 * `invalid_request_error`.
 */
export function isToolsUnsupported(status: number, body: string): boolean {
  return status === 400 && /not supported for this model/i.test(body) && /\btool/i.test(body);
}

/**
 * True for a 400 that refuses the structured-output request: the model does
 * not offer it, or the schema is one it will not compile. A 400 about anything
 * else (a prompt too long, a bad key) is not read as a mode refusal.
 */
export function isStructuredUnsupported(status: number, body: string): boolean {
  return status === 400 && /output_config|json_schema|structured output|output format|schema/i.test(body) && !/prompt is too long/i.test(body);
}

/** The instruction that asks for the tool call, now that the call cannot be forced. */
export function toolInstruction(name: string): string {
  return `Return your result by calling the ${name} tool exactly once, with the complete result as its input. Do not answer in text.`;
}

/** The text path's user turn when a schema exists: the same JSON Schema, as text. */
export function schemaInText(user: string, jsonSchema: unknown): string {
  return `${user}\n\nRESPONSE SCHEMA\nReply with one JSON object that matches this JSON Schema exactly: every required field, the exact field names, and only the listed enum values.\n${JSON.stringify(jsonSchema)}\n\n${JSON_ONLY_INSTRUCTION}`;
}

/** What the probe script and tests read: the provider's per-model mode memory. */
export interface AnthropicProviderState {
  readonly refused: ReadonlyMap<string, ReadonlySet<ShapeMode>>;
}

export function anthropicModelProvider(opts?: {
  apiKey?: string;
  fetchImpl?: typeof fetch;
  /** Modes known up front not to work for a model id, skipped without a refused request. */
  knownUnsupported?: Record<string, readonly ShapeMode[]>;
}): ModelProvider & AnthropicProviderState {
  const apiKey = opts?.apiKey ?? process.env.ANTHROPIC_API_KEY;
  const doFetch = opts?.fetchImpl ?? fetch;
  // Modes each model refused in this process, so later calls skip straight to
  // a mode it accepts instead of spending a refused request every time.
  const refused = new Map<string, Set<ShapeMode>>();
  for (const [model, modes] of Object.entries(opts?.knownUnsupported ?? {})) refused.set(model, new Set(modes));
  const refuse = (model: string, mode: ShapeMode) => {
    const set = refused.get(model) ?? new Set<ShapeMode>();
    set.add(mode);
    refused.set(model, set);
  };

  return {
    refused,
    async structured({ stage, system, user, parse, cachePrefix, schema }) {
      if (!apiKey) throw new Error("ANTHROPIC_API_KEY is not set");
      const envVar = STAGE_MODEL_ENV[stage] ?? "MODEL_WRITE";
      const model = process.env[envVar];
      if (!model) throw new Error(`${envVar} is not set; model choice is configuration, not a default`);

      const started = Date.now();
      const mainBlock = {
        type: "text" as const,
        text: cachePrefix ?? system,
        ...(cachePrefix ? { cache_control: { type: "ephemeral" as const } } : {}),
      };

      // The caller's zod schema, rendered once. Structured outputs takes a
      // reduced form; a schema it cannot express skips that mode.
      const jsonSchema = schema ? toJsonSchema(schema) : null;
      const structuredSchema = jsonSchema ? toStructuredOutputSchema(jsonSchema) : null;
      const tool = jsonSchema
        ? {
            name: `submit_${stage}`,
            description: `Submit the ${stage} result. The input must match this schema exactly: every required field, the exact field names, and only the listed enum values.`,
            input_schema: jsonSchema,
          }
        : null;

      // No thinking, temperature or effort parameter is sent: the model runs
      // its own defaults, and a thinking model's reply carries thinking blocks
      // ahead of the text or tool call, which are read past and replayed
      // unchanged on the retry.
      const bodyFor = (mode: ShapeMode | null, messages: Message[]) => ({
        model,
        max_tokens: maxTokensFor(stage),
        system: mode === "tool" && tool ? [mainBlock, { type: "text", text: toolInstruction(tool.name) }] : [mainBlock],
        ...(mode === "tool" && tool ? { tools: [tool], tool_choice: { type: "auto" } } : {}),
        ...(mode === "structured" && structuredSchema
          ? { output_config: { format: { type: "json_schema", schema: structuredSchema } } }
          : {}),
        messages,
      });

      let costUsd = 0;
      const send = async (mode: ShapeMode | null, messages: Message[]): Promise<MessagesResponse> => {
        const res = await doFetch(ENDPOINT, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-api-key": apiKey,
            "anthropic-version": "2023-06-01",
          },
          body: JSON.stringify(bodyFor(mode, messages)),
        });
        if (!res.ok) {
          const text = await res.text();
          if (mode === "tool" && isToolsUnsupported(res.status, text)) throw new ModeUnsupportedError(mode, text);
          if (mode === "structured" && isStructuredUnsupported(res.status, text)) throw new ModeUnsupportedError(mode, text);
          throw new Error(`Model call failed for stage ${stage}: ${res.status} ${text}`);
        }
        const body = (await res.json()) as MessagesResponse;
        costUsd += costOf(model, body.usage);
        return body;
      };

      // The raw value: the tool's input, or else the text reply parsed
      // tolerantly. Throws the unparseable-JSON error for a text reply that is
      // not JSON.
      const rawOf = (body: MessagesResponse): { raw: unknown; text: string; toolUseId: string | null } => {
        const used = tool ? body.content.find((c) => c.type === "tool_use" && c.name === tool.name) : undefined;
        if (used) return { raw: (used as { input: unknown }).input, text: "", toolUseId: (used as { id: string }).id };
        const text = (body.content.find((c) => c.type === "text") as { text?: string } | undefined)?.text ?? "";
        return { raw: extractJson(stage, text), text, toolUseId: null };
      };

      // The conversation must end with a user message: no assistant prefill.
      const openingFor = (mode: ShapeMode | null): Message => ({
        role: "user",
        content:
          mode === "structured" || mode === "tool"
            ? user
            : jsonSchema
              ? schemaInText(user, jsonSchema)
              : `${user}\n\n${JSON_ONLY_INSTRUCTION}`,
      });

      // Without a schema (the review-reply drafter, which falls back to its
      // template on any failure), one text call parsed once, as before.
      if (!jsonSchema) {
        const only = await send(null, [openingFor(null)]);
        return { value: parse(rawOf(only).raw), costUsd, ms: Date.now() - started };
      }

      // The first call walks the modes this model has not refused. A refusal
      // is a 400 before any output, so nothing was generated or billed and it
      // is not the retry. The last mode's refusal is a real error.
      const modes = MODE_ORDER.filter((m) => !(refused.get(model)?.has(m)) && (m !== "structured" || structuredSchema !== null));
      let mode: ShapeMode = modes[0] ?? "text";
      let opening = openingFor(mode);
      let first: MessagesResponse | null = null;
      for (const candidate of modes.length > 0 ? modes : (["text"] as ShapeMode[])) {
        mode = candidate;
        opening = openingFor(mode);
        try {
          first = await send(mode, [opening]);
          break;
        } catch (err) {
          if (!(err instanceof ModeUnsupportedError) || mode === "text") throw err;
          refuse(model, mode);
        }
      }
      if (!first) throw new Error(`Model call failed for stage ${stage}: no request shape was accepted`);

      let failure: { issues: string; feedback: string; raw: unknown; text: string; toolUseId: string | null };
      try {
        const reply = rawOf(first);
        try {
          return { value: parse(reply.raw), costUsd, ms: Date.now() - started };
        } catch (err) {
          if (!isSchemaError(err)) throw err;
          const issues = formatIssues(err.issues);
          failure = { issues, feedback: `The reply did not match the schema. Zod issues:\n${issues}`, ...reply };
        }
      } catch (err) {
        if (!(err instanceof Error) || !err.message.startsWith(`Stage ${stage} returned unparseable JSON`)) throw err;
        failure = { issues: err.message, feedback: err.message, raw: undefined, text: "", toolUseId: null };
      }

      // One retry, in the same mode, with the issues fed back. The assistant
      // turn is the model's own reply (thinking blocks included, unchanged), so
      // the conversation still ends with a user message.
      const truncated = first.stop_reason === "max_tokens" ? " The reply was cut off at the token limit; keep it shorter." : "";
      const how = mode === "tool" && tool ? `Call the ${tool.name} tool again` : "Reply again with one JSON object and nothing else";
      const retryAsk = `${failure.feedback}\n\n${how}, with the complete corrected result and every required field.${truncated}`;
      const retryTurn: Message = failure.toolUseId
        ? {
            role: "user",
            content: [{ type: "tool_result", tool_use_id: failure.toolUseId, is_error: true, content: retryAsk }],
          }
        : { role: "user", content: retryAsk };
      const second = await send(mode, [opening, { role: "assistant", content: first.content }, retryTurn]).catch((err: unknown) => {
        if (err instanceof ModeUnsupportedError) throw new Error(`Model call failed for stage ${stage}: 400 ${err.message}`);
        throw err;
      });

      let retried: { raw: unknown; text: string };
      try {
        retried = rawOf(second);
      } catch (err) {
        throw new ModelReplySchemaError(stage, err instanceof Error ? err.message : String(err), "");
      }
      try {
        return { value: parse(retried.raw), costUsd, ms: Date.now() - started };
      } catch (err) {
        if (!isSchemaError(err)) throw err;
        throw new ModelReplySchemaError(stage, formatIssues(err.issues), excerptOf(retried.raw, retried.text));
      }
    },
  };
}
