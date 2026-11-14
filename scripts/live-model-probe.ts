/**
 * One PLAN call and one WRITE call through the real live provider at this
 * head, against the production model config, to prove a model-compatibility
 * fix before it merges.
 *
 *   ANTHROPIC_API_KEY=... MODEL_PLAN=claude-sonnet-5-5 MODEL_WRITE=claude-sonnet-5-5 \
 *     npx tsx scripts/live-model-probe.ts
 *
 *   npx tsx scripts/live-model-probe.ts --dry-run   # no key, no network: a canned API
 *
 * What it does:
 * - Model ids come from MODEL_PLAN and MODEL_WRITE, exactly as production reads
 *   them (`src/lib/providers/models/anthropic.ts`). The key comes from
 *   ANTHROPIC_API_KEY and is never printed: no header is printed at all.
 * - The tenant is in memory: the vandenberg-roofing fixture's facts (a recorded
 *   fixture, no tenant data) with vertical trades_replacement, the pack pin a
 *   real tenant row gets.
 * - The requests are built by `src/lib/pipeline/model-calls.ts`, the same
 *   module the pipeline calls, and go through `anthropicModelProvider`, so the
 *   probe sends what production sends, including the structured-output, auto
 *   tool and text fallbacks and the one retry.
 * - It writes nothing anywhere. No store, no database: this file imports no
 *   Supabase client and no site store, directly or through what it imports.
 * - It prints, per HTTP request: the request shape (model, max_tokens, which of
 *   output_config / tools / tool_choice are present, system and message
 *   sizes), the status, stop_reason, content block types and usage; then a
 *   ~500 character excerpt of the reply and the zod parse result.
 *
 * Cost: two to six requests at the configured model's rates (a refused request
 * is a 400 and is not billed). It exits 1 if either call fails.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BusinessFacts, type SitePlan } from "@/lib/schemas/site";
import { anthropicModelProvider } from "@/lib/providers/models/anthropic";
import { planCall, writeCall } from "@/lib/pipeline/model-calls";

const DRY_RUN = process.argv.includes("--dry-run");
const FIXTURE = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");
const VERTICAL = "trades_replacement" as const;

const line = (s = "") => process.stdout.write(`${s}\n`);
const excerpt = (v: unknown, n = 500) => {
  const s = typeof v === "string" ? v : JSON.stringify(v);
  return s.length > n ? `${s.slice(0, n)}...` : s;
};

interface SentBody {
  model?: string;
  max_tokens?: number;
  system?: Array<{ text?: string; cache_control?: unknown }>;
  tools?: Array<{ name: string; input_schema: unknown }>;
  tool_choice?: unknown;
  output_config?: { format?: { type?: string; schema?: unknown } };
  thinking?: unknown;
  temperature?: unknown;
  messages?: Array<{ role: string; content: unknown }>;
}

/** The request shape with no headers and no key: only what the body says about its form. */
function shapeOf(body: SentBody) {
  return {
    model: body.model,
    max_tokens: body.max_tokens,
    output_config: body.output_config
      ? { format: body.output_config.format?.type, schemaChars: JSON.stringify(body.output_config.format?.schema ?? {}).length }
      : "absent",
    tools: body.tools ? body.tools.map((t) => ({ name: t.name, schemaChars: JSON.stringify(t.input_schema).length })) : "absent",
    tool_choice: body.tool_choice ?? "absent",
    thinking: body.thinking ?? "absent",
    temperature: body.temperature ?? "absent",
    system: (body.system ?? []).map((b) => ({ chars: (b.text ?? "").length, cached: Boolean(b.cache_control) })),
    messages: (body.messages ?? []).map((m) => ({
      role: m.role,
      chars: typeof m.content === "string" ? m.content.length : JSON.stringify(m.content).length,
    })),
  };
}

/** Logs each request's shape and each response's outcome, then passes it through unchanged. */
function loggingFetch(inner: typeof fetch): typeof fetch {
  let n = 0;
  return (async (url: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    n += 1;
    const body = JSON.parse(String(init?.body ?? "{}")) as SentBody;
    line(`  request ${n}: ${JSON.stringify(shapeOf(body))}`);
    const res = await inner(url, init);
    const text = await res.clone().text();
    if (!res.ok) {
      line(`  response ${n}: HTTP ${res.status} ${excerpt(text, 400)}`);
    } else {
      const parsed = JSON.parse(text) as { stop_reason?: string; content?: Array<{ type: string }>; usage?: unknown };
      line(
        `  response ${n}: HTTP ${res.status} stop_reason=${parsed.stop_reason} blocks=${(parsed.content ?? []).map((c) => c.type).join(",")} usage=${JSON.stringify(parsed.usage)}`,
      );
    }
    return res;
  }) as typeof fetch;
}

/** A canned Messages API for --dry-run: answers in the shape it is asked, with the fixture's plan and first page. */
function cannedApi(): typeof fetch {
  const plan = JSON.parse(readFileSync(join(FIXTURE, "plan.json"), "utf8")) as SitePlan;
  const home = JSON.parse(readFileSync(join(FIXTURE, "pages", "home.json"), "utf8")) as unknown;
  return (async (_url: unknown, init?: { body?: unknown }) => {
    const body = JSON.parse(String(init?.body)) as SentBody;
    if (body.tool_choice && (body.tool_choice as { type?: string }).type !== "auto") {
      return new Response('{"type":"error","error":{"type":"invalid_request_error","message":"tool_choice: type \\"tool\\" and \\"any\\" are not supported for this model."}}', { status: 400 });
    }
    const isPlan = (body.system?.[0]?.text ?? "").startsWith("You plan the structure");
    const value = isPlan ? plan : home;
    const content = body.tools
      ? [{ type: "thinking", thinking: "", signature: "x" }, { type: "tool_use", id: "toolu_dry", name: body.tools[0]!.name, input: value }]
      : [{ type: "thinking", thinking: "", signature: "x" }, { type: "text", text: JSON.stringify(value) }];
    return new Response(JSON.stringify({ content, stop_reason: "end_turn", usage: { input_tokens: 0, output_tokens: 0 } }), { status: 200 });
  }) as typeof fetch;
}

async function main(): Promise<number> {
  if (DRY_RUN) {
    process.env.ANTHROPIC_API_KEY ??= "dry-run-no-key";
    process.env.MODEL_PLAN ??= "dry-run-model";
    process.env.MODEL_WRITE ??= process.env.MODEL_PLAN;
  }
  for (const name of ["ANTHROPIC_API_KEY", "MODEL_PLAN", "MODEL_WRITE"]) {
    if (!process.env[name]?.trim()) {
      line(`${name} is not set. Set it in the environment (the key is read, never printed).`);
      return 2;
    }
  }
  line(DRY_RUN ? "DRY RUN: canned API, no network, no key." : "LIVE: real Anthropic API. Nothing is written anywhere.");
  line(`MODEL_PLAN=${process.env.MODEL_PLAN} MODEL_WRITE=${process.env.MODEL_WRITE} ANTHROPIC_API_KEY=(set, not shown)`);
  line(`tenant: in memory, vandenberg-roofing fixture facts, vertical ${VERTICAL}`);

  const facts = BusinessFacts.parse(JSON.parse(readFileSync(join(FIXTURE, "facts.json"), "utf8")) as unknown);
  const provider = anthropicModelProvider({ fetchImpl: loggingFetch(DRY_RUN ? cannedApi() : fetch) });

  // Each call's parse is wrapped only to show the reply and the zod result;
  // the provider's own retry still sees the same throw.
  const showing = <T>(label: string, call: ReturnType<typeof planCall> | ReturnType<typeof writeCall>) => ({
    ...call,
    parse: (raw: unknown): T => {
      line(`  ${label} reply (excerpt): ${excerpt(raw)}`);
      try {
        const value = call.parse(raw) as T;
        line(`  ${label} zod parse: OK`);
        return value;
      } catch (err) {
        const issues = (err as { issues?: Array<{ path: Array<string | number>; message: string }> }).issues;
        line(`  ${label} zod parse: FAILED ${issues ? issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ") : String(err)}`);
        throw err;
      }
    },
  });

  let ok = true;
  let plan: SitePlan | null = null;
  line("\nPLAN");
  try {
    const result = await provider.structured(showing<SitePlan>("plan", planCall(facts, VERTICAL)));
    plan = result.value;
    line(`  PLAN OK: tone=${plan.tone} theme=${plan.theme} pack=${plan.pack} pages=${plan.pages.map((p) => p.path).join(",")} cost=$${result.costUsd.toFixed(4)} ms=${result.ms}`);
  } catch (err) {
    ok = false;
    line(`  PLAN FAILED: ${err instanceof Error ? err.message : String(err)}`);
  }

  line("\nWRITE (first page of the plan, claims contract 2 as the API channel uses)");
  if (!plan) {
    line("  skipped: no plan");
  } else {
    try {
      const spec = plan.pages[0]!;
      const result = await provider.structured(showing("write", writeCall(facts, plan, spec, 2)));
      const page = result.value as { path: string; sections: unknown[] };
      line(`  WRITE OK: path=${page.path} sections=${page.sections.length} cost=$${result.costUsd.toFixed(4)} ms=${result.ms}`);
    } catch (err) {
      ok = false;
      line(`  WRITE FAILED: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const learned = [...provider.refused.entries()].map(([m, modes]) => `${m}: ${[...modes].join(",")}`);
  line(`\nshapes refused by the model this run: ${learned.length ? learned.join("; ") : "none"}`);
  line(ok ? "RESULT: PASS" : "RESULT: FAIL");
  return ok ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (err: unknown) => {
    line(`probe crashed: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  },
);
