import type { ModelProvider } from "../types";
import { costOf, type Usage } from "./pricing";
import { toJsonSchema } from "./json-schema";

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
 * When the caller passes its zod `schema` (PLAN and WRITE do), the reply is a
 * forced tool call whose input schema is generated from that zod schema, so the
 * model is given the exact field names and enums. Without one, JSON comes from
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

export function anthropicModelProvider(opts?: { apiKey?: string; fetchImpl?: typeof fetch }): ModelProvider {
  const apiKey = opts?.apiKey ?? process.env.ANTHROPIC_API_KEY;
  const doFetch = opts?.fetchImpl ?? fetch;

  return {
    async structured({ stage, system, user, parse, cachePrefix, schema }) {
      if (!apiKey) throw new Error("ANTHROPIC_API_KEY is not set");
      const envVar = STAGE_MODEL_ENV[stage] ?? "MODEL_WRITE";
      const model = process.env[envVar];
      if (!model) throw new Error(`${envVar} is not set; model choice is configuration, not a default`);

      const started = Date.now();
      const systemBlocks = [
        {
          type: "text" as const,
          text: cachePrefix ?? system,
          ...(cachePrefix ? { cache_control: { type: "ephemeral" as const } } : {}),
        },
      ];

      // With a schema, the reply is a forced tool call whose input schema is
      // generated from the caller's zod schema, so the model is given the exact
      // field names and enums. Tools sit ahead of the system prompt in the
      // cache prefix, so WRITE's cached prefix covers the schema as well.
      const tool = schema
        ? {
            name: `submit_${stage}`,
            description: `Submit the ${stage} result. The input must match this schema exactly: every required field, the exact field names, and only the listed enum values.`,
            input_schema: toJsonSchema(schema),
          }
        : null;

      let costUsd = 0;
      const send = async (messages: Message[]): Promise<MessagesResponse> => {
        const res = await doFetch(ENDPOINT, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-api-key": apiKey,
            "anthropic-version": "2023-06-01",
          },
          body: JSON.stringify({
            model,
            max_tokens: 4096,
            system: systemBlocks,
            ...(tool ? { tools: [tool], tool_choice: { type: "tool", name: tool.name } } : {}),
            messages,
          }),
        });
        if (!res.ok) {
          throw new Error(`Model call failed for stage ${stage}: ${res.status} ${await res.text()}`);
        }
        const body = (await res.json()) as MessagesResponse;
        costUsd += costOf(model, body.usage);
        return body;
      };

      // The raw value: the forced tool's input, or else the text reply parsed
      // tolerantly. Throws the unparseable-JSON error for a text reply that is
      // not JSON.
      const rawOf = (body: MessagesResponse): { raw: unknown; text: string; toolUseId: string | null } => {
        const used = tool ? body.content.find((c) => c.type === "tool_use" && c.name === tool.name) : undefined;
        if (used) return { raw: (used as { input: unknown }).input, text: "", toolUseId: (used as { id: string }).id };
        const text = (body.content.find((c) => c.type === "text") as { text?: string } | undefined)?.text ?? "";
        return { raw: extractJson(stage, text), text, toolUseId: null };
      };

      // The conversation must end with a user message: no assistant prefill.
      const opening: Message = { role: "user", content: tool ? user : `${user}\n\n${JSON_ONLY_INSTRUCTION}` };
      const first = await send([opening]);

      // Without a schema (the review-reply drafter, which falls back to its
      // template on any failure), the reply is parsed once, as before.
      if (!tool) return { value: parse(rawOf(first).raw), costUsd, ms: Date.now() - started };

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

      // One retry, with the issues fed back. The assistant turn is the model's
      // own reply, so the conversation still ends with a user message.
      const truncated = first.stop_reason === "max_tokens" ? " The reply was cut off at the token limit; keep it shorter." : "";
      const retryAsk = `${failure.feedback}\n\nSend the complete corrected result again, with every required field.${truncated}`;
      const retryTurn: Message = failure.toolUseId
        ? {
            role: "user",
            content: [{ type: "tool_result", tool_use_id: failure.toolUseId, is_error: true, content: retryAsk }],
          }
        : { role: "user", content: retryAsk };
      const second = await send([opening, { role: "assistant", content: first.content }, retryTurn]);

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
