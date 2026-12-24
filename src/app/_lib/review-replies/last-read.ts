import type { GbpStore } from "@/app/_lib/gbp/store";
import { alertOf, recoveryOf } from "./post";
import type { OwnerReplyDeps } from "./owner";
import { asSettler, judge, readableConnection, record, type ReadAnswer } from "./recovery";
import type { ReviewRepliesStore } from "./store";
import { replyWiring } from "./wiring";

/**
 * Issue #69, compliance ruling on PR #946: after a disconnect or a turn-off we
 * make no Google call for replies. So for a reply whose post may have landed,
 * one short read is asked just before the revoke. The revoke never waits for
 * Google's answer; what is still unconfirmed is left on record and ops is told.
 */

/** The most the lookup of what to read may take before the revoke goes ahead. */
export const LAST_READ_PREPARE_MS = 1_000;
/** The most Google is waited for, after the revoke. */
export const LAST_READ_ANSWER_MS = 3_000;

export interface LastReadDeps {
  readonly gbpStore: GbpStore;
  readonly replies?: ReviewRepliesStore;
  readonly deps?: OwnerReplyDeps;
}

const within = <T>(ms: number, work: Promise<T>, late: T): Promise<T> => {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([work, new Promise<T>((done) => (timer = setTimeout(done, ms, late)))]).finally(() => clearTimeout(timer));
};

/** Asks Google now; call the returned function after the revoke to record what it showed. Neither step throws. */
export async function beginLastRead(slug: string, input: LastReadDeps): Promise<() => Promise<void>> {
  const nothing = async () => {};
  try {
    const { gbpStore, deps = {} } = input;
    const replies = input.replies ?? deps.replies ?? replyWiring().replies;
    const ctx = recoveryOf(gbpStore, replies, deps);
    let cancelled = false;
    const prepare = async () => {
      const asked = [];
      for (const attempt of await replies.attempts.list(slug)) {
        const connection = ctx.gbp && !attempt.confirmedAt ? await readableConnection(gbpStore, attempt) : null;
        // Too late: the revoke has gone ahead, and no call may follow it.
        if (cancelled) break;
        const answer: Promise<ReadAnswer> | null = connection
          ? (ctx.gbp!.readNow ?? ctx.gbp!.getReview)(connection.ref, attempt.reviewId).then((review) => ({ review }), (error: unknown) => ({ error }))
          : null;
        asked.push({ attempt, answer });
      }
      return asked;
    };
    const looking = prepare();
    const asked = await within(LAST_READ_PREPARE_MS, looking, []);
    cancelled = true;
    if (asked.length === 0) return nothing;
    return async () => {
      for (const { attempt, answer } of asked) {
        try {
          const got = answer ? await within(LAST_READ_ANSWER_MS, answer, { error: new Error("no answer in time") }) : null;
          const outcome = await asSettler(attempt, ctx, async (current) =>
            current.confirmedAt || (got && judge(current, got) === "ours") ? await record(current, ctx) : "held",
          );
          if (outcome !== "recorded") ctx.alert({ event: "review_reply.attempt_unconfirmed", tenant: slug, review: attempt.reviewId });
        } catch {
          ctx.alert({ event: "review_reply.attempt_unconfirmed", tenant: slug, review: attempt.reviewId });
        }
      }
    };
  } catch {
    alertOf(input.deps ?? {})({ event: "review_reply.last_read_failed", tenant: slug });
    return nothing;
  }
}
