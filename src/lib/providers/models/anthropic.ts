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
 */

const ENDPOINT = "https://api.anthropic.com/v1/messages";

const STAGE_MODEL_ENV: Record<string, string> = {
  plan: "MODEL_PLAN",
  write: "MODEL_WRITE",
  dress: "MODEL_WRITE",
  qa: "MODEL_PLAN",
  refresh: "MODEL_REFRESH",
};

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
          messages: [
            { role: "user", content: user },
            // Prefilling the opening brace keeps the response to JSON without a
            // preamble, so the parse never has to strip prose.
            { role: "assistant", content: "{" },
          ],
        }),
      });

      if (!res.ok) {
        throw new Error(`Model call failed for stage ${stage}: ${res.status} ${await res.text()}`);
      }

      const body = (await res.json()) as {
        content: Array<{ type: string; text?: string }>;
        usage: Usage;
      };

      const text = "{" + (body.content.find((c) => c.type === "text")?.text ?? "");
      let raw: unknown;
      try {
        raw = JSON.parse(text);
      } catch {
        throw new Error(`Stage ${stage} returned unparseable JSON. First 200 chars: ${text.slice(0, 200)}`);
      }

      return { value: parse(raw), costUsd: costOf(model, body.usage), ms: Date.now() - started };
    },
  };
}
