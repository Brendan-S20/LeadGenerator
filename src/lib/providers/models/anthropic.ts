import type { ModelProvider } from "../types";
import { costOf, type Usage } from "./pricing";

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
 * failed every stage on 2026-11-14. JSON comes from an instruction appended to
 * the user turn plus a tolerant parse (`extractJson`), and `parse` stays the
 * schema contract.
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

export function anthropicModelProvider(opts?: { apiKey?: string; fetchImpl?: typeof fetch }): ModelProvider {
  const apiKey = opts?.apiKey ?? process.env.ANTHROPIC_API_KEY;
  const doFetch = opts?.fetchImpl ?? fetch;

  return {
    async structured({ stage, system, user, parse, cachePrefix }) {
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
          // The conversation must end with a user message: no assistant prefill.
          messages: [{ role: "user", content: `${user}\n\n${JSON_ONLY_INSTRUCTION}` }],
        }),
      });

      if (!res.ok) {
        throw new Error(`Model call failed for stage ${stage}: ${res.status} ${await res.text()}`);
      }

      const body = (await res.json()) as {
        content: Array<{ type: string; text?: string }>;
        usage: Usage;
      };

      const text = body.content.find((c) => c.type === "text")?.text ?? "";
      const raw = extractJson(stage, text);

      return { value: parse(raw), costUsd: costOf(model, body.usage), ms: Date.now() - started };
    },
  };
}
