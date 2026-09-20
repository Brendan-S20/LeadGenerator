import { createHash } from "node:crypto";
import type { ZodTypeAny } from "zod";
import { SitePage, SitePlan } from "@/lib/schemas/site";
import type { ModelProvider } from "../types";
import { toJsonSchema, type JsonSchema } from "./json-schema";

/**
 * The handoff channel: a model provider that collects prompts instead of
 * sending them, so a human can answer them in a Claude Code session and feed
 * the responses back.
 *
 * This is a development and fixture-recording channel, never the production
 * path. See ADR-0009. Production generation goes through the anthropic provider
 * on the API, because a consumer subscription is not licensed to serve customer
 * workloads and the product has to generate without a person in the loop.
 *
 * What the channel preserves, and the reason it is worth having: the prompts are
 * the exact strings the live provider would have sent, the responses go through
 * the same `parse` the live provider calls, and the recorded artifacts land in
 * the standard fixture layout so the QA gate and the renderer see no difference.
 *
 * What it cannot give us: a cost number or a latency number. Both are recorded
 * as zero and marked `channel: "handoff"` so nobody reads them as measurements.
 */

export type HandoffStage = Parameters<ModelProvider["structured"]>[0]["stage"];

export const HANDOFF_CHANNEL = "handoff" as const;

/**
 * The response schema per stage, for documentation inside the emitted prompt.
 *
 * This is a second statement of something the pipeline already knows, which is a
 * drift risk, so it is checked rather than trusted: every call compares this
 * schema's rejection of a probe object against the caller's own `parse`, and a
 * disagreement is reported on the call and printed by the CLI. The authority is
 * always the caller's `parse`. This map only decides what the prompt says.
 */
const STAGE_SCHEMA: Partial<Record<HandoffStage, ZodTypeAny>> = {
  plan: SitePlan,
  write: SitePage,
  dress: SitePage,
};

export interface HandoffIssue {
  path: string;
  code: string;
  message: string;
}

/** A single model call the pipeline made, captured rather than sent. */
export interface HandoffCall {
  /** One-based position in the run. The pipeline is sequential, so this is stable. */
  index: number;
  /** Filename stem, for example `02-write-roof-replacement`. */
  id: string;
  stage: HandoffStage;
  system: string;
  user: string;
  cachePrefix?: string;
  /** Identifies the exact prompt text, so ingest can prove the answer belongs to it. */
  promptHash: string;
  schema: JsonSchema;
  /** False when the declared schema disagrees with the caller's parse. */
  schemaVerified: boolean;
  /** True when an earlier call in this run was answered with a stand-in value. */
  dependsOnSubstitute: boolean;
  answered: boolean;
}

export interface HandoffResponseInput {
  index: number;
  /** Where it came from, named in every error message. */
  file: string;
  value: unknown;
}

/** Thrown when a human-supplied response does not satisfy the pipeline's own parse. */
export class HandoffResponseError extends Error {
  constructor(
    readonly file: string,
    readonly callId: string,
    readonly issues: HandoffIssue[],
    readonly detail?: string,
  ) {
    super(`${file} is not a valid response for ${callId}`);
    this.name = "HandoffResponseError";
  }

  format(): string {
    const lines = [`${this.file} is not a valid ${this.callId} response.`];
    if (this.issues.length > 0) {
      for (const issue of this.issues) {
        lines.push(`  at ${issue.path || "(root)"}: ${issue.message} [${issue.code}]`);
      }
    } else if (this.detail) {
      lines.push(`  ${this.detail}`);
    }
    lines.push("Fix the file and run the ingest again. Nothing was recorded.");
    return lines.join("\n");
  }
}

/** Internal signal: the run cannot go further until a human answers a prompt. */
export class HandoffPause extends Error {
  constructor(readonly callId: string) {
    super(`Handoff paused at ${callId}`);
    this.name = "HandoffPause";
  }
}

export interface HandoffCollector {
  provider: ModelProvider;
  /** Every call the run made, in order, answered and pending alike. */
  calls: HandoffCall[];
  /** Parsed values by call index, for the calls that had a recorded response. */
  values: Map<number, unknown>;
}

export interface CollectorOptions {
  responses?: HandoffResponseInput[];
  /** Guards against a pipeline change that loops. Six pages is five write calls. */
  maxCalls?: number;
}

const PROBE = { northlightHandoffProbe: true };

/**
 * Builds the collecting provider.
 *
 * Behavior per call, in order:
 *
 * 1. A recorded response for this call index is parsed through the caller's own
 *    `parse` and returned. A failure throws `HandoffResponseError` naming the
 *    file and the zod paths.
 * 2. With no recorded response, the call is captured as pending. If an earlier
 *    call of the same stage was answered, its value stands in so the run can
 *    continue and every remaining prompt of that stage is emitted in one round.
 *    Otherwise the run pauses with `HandoffPause`.
 *
 * The stand-in is what makes the round count three instead of one per page, and
 * it is only sound because a WRITE prompt is built from the facts and the plan,
 * not from the previous page. That assumption is not taken on faith: every
 * prompt carries a hash, the manifest keeps it, and ingest re-derives the prompt
 * with the real predecessor values and refuses a response whose prompt changed.
 */
export function createHandoffCollector(opts: CollectorOptions = {}): HandoffCollector {
  const responses = new Map<number, HandoffResponseInput>();
  for (const r of opts.responses ?? []) responses.set(r.index, r);
  const maxCalls = opts.maxCalls ?? 64;

  const calls: HandoffCall[] = [];
  const values = new Map<number, unknown>();
  const lastValueByStage = new Map<HandoffStage, unknown>();
  let substituted = false;
  let index = 0;

  const provider: ModelProvider = {
    async structured({ stage, system, user, parse, cachePrefix }) {
      index += 1;
      if (index > maxCalls) {
        throw new Error(
          `Handoff collector stopped after ${maxCalls} calls. The pipeline is making more model calls than this channel expects.`,
        );
      }

      const declared = STAGE_SCHEMA[stage];
      const call: HandoffCall = {
        index,
        id: callId(index, stage, user),
        stage,
        system,
        user,
        ...(cachePrefix ? { cachePrefix } : {}),
        promptHash: promptHash(stage, system, user),
        schema: declared ? toJsonSchema(declared) : {},
        schemaVerified: declared ? agreesWithParse(declared, parse) : false,
        dependsOnSubstitute: substituted,
        answered: false,
      };
      calls.push(call);

      const recorded = responses.get(index);
      if (recorded) {
        const value = parseOrThrow(recorded, call, parse);
        call.answered = true;
        values.set(index, value);
        lastValueByStage.set(stage, value);
        return { value, costUsd: 0, ms: 0 };
      }

      const standIn = lastValueByStage.get(stage);
      if (standIn === undefined) throw new HandoffPause(call.id);
      substituted = true;
      return { value: standIn as never, costUsd: 0, ms: 0 };
    },
  };

  return { provider, calls, values };
}

function parseOrThrow<T>(
  recorded: HandoffResponseInput,
  call: HandoffCall,
  parse: (raw: unknown) => T,
): T {
  try {
    return parse(recorded.value);
  } catch (err) {
    const issues = zodIssues(err);
    throw new HandoffResponseError(
      recorded.file,
      call.id,
      issues ?? [],
      err instanceof Error ? err.message : String(err),
    );
  }
}

/** Normalizes a zod error into issues with printable paths, or null if it is not one. */
export function zodIssues(err: unknown): HandoffIssue[] | null {
  if (!err || typeof err !== "object") return null;
  const raw = (err as { issues?: unknown }).issues;
  if (!Array.isArray(raw)) return null;
  return raw.map((issue) => {
    const i = issue as { path?: unknown[]; code?: string; message?: string };
    return {
      path: Array.isArray(i.path) ? i.path.map((p) => String(p)).join(".") : "",
      code: i.code ?? "invalid",
      message: i.message ?? "invalid",
    };
  });
}

/**
 * Cheap agreement check between the schema we print and the parse that decides.
 *
 * Both are given the same nonsense object. If they reject it with the same issue
 * paths and codes, they are the same contract in every way this channel cares
 * about. A disagreement means a pipeline stage changed its schema and the prompt
 * would be documenting the wrong shape.
 */
function agreesWithParse(declared: ZodTypeAny, parse: (raw: unknown) => unknown): boolean {
  return signature(() => declared.parse(PROBE)) === signature(() => parse(PROBE));
}

function signature(run: () => unknown): string {
  try {
    run();
    return "accepted";
  } catch (err) {
    const issues = zodIssues(err);
    if (!issues) return `threw:${err instanceof Error ? err.message : String(err)}`;
    return issues
      .map((i) => `${i.path}:${i.code}`)
      .sort()
      .join("|");
  }
}

export function promptHash(stage: HandoffStage, system: string, user: string): string {
  return createHash("sha256").update(`${stage}\n${system}\n${user}`).digest("hex").slice(0, 16);
}

/**
 * Filename stem for a call. The label is cosmetic: it comes from the PAGE line
 * the write prompt carries, so a directory of prompts is readable. Nothing is
 * keyed on it; the index is the identity.
 */
export function callId(index: number, stage: HandoffStage, user: string): string {
  const pad = String(index).padStart(2, "0");
  const label = labelFrom(user);
  return label ? `${pad}-${stage}-${label}` : `${pad}-${stage}`;
}

function labelFrom(user: string): string {
  const match = /^PAGE:\s*(\S+)/m.exec(user);
  if (!match?.[1]) return "";
  return slugifyPath(match[1]);
}

/** `/` becomes `home`, `/roof-repair` becomes `roof-repair`, `/a/b` becomes `a-b`. */
export function slugifyPath(path: string): string {
  const trimmed = path.replace(/^\/+|\/+$/g, "");
  if (trimmed === "") return "home";
  return trimmed.replace(/[^a-z0-9]+/gi, "-").toLowerCase();
}

export function pendingCalls(collector: HandoffCollector): HandoffCall[] {
  return collector.calls.filter((c) => !c.answered);
}

export function answeredCalls(collector: HandoffCollector): HandoffCall[] {
  return collector.calls.filter((c) => c.answered);
}

/**
 * Reads a response the human dropped next to the prompt.
 *
 * A fenced code block is tolerated because that is what a Claude session prints
 * and asking a person to strip it by hand is an invitation to a truncated file.
 * Anything else that is not one JSON object is refused with the file named.
 */
export function parseResponseText(text: string, file: string, forCall: string): unknown {
  let body = text.trim();
  const fenced = /^```(?:json)?\s*\n([\s\S]*?)\n```\s*$/m.exec(body);
  if (fenced?.[1]) body = fenced[1].trim();
  if (body === "") {
    throw new HandoffResponseError(file, forCall, [], "the file is empty");
  }
  try {
    return JSON.parse(body) as unknown;
  } catch (err) {
    const first = body.slice(0, 120).replace(/\s+/g, " ");
    throw new HandoffResponseError(
      file,
      forCall,
      [],
      `not JSON: ${err instanceof Error ? err.message : String(err)}. Starts with: ${first}`,
    );
  }
}
