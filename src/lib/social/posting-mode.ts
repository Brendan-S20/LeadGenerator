/**
 * When a business's social posts go out (issue #180). Brendan, Nov 10 2026
 * at 2:30 PM ET, relayed by Helm: "Let each business choose approve or
 * auto-post".
 *
 *   approve  every post waits for the owner to approve its exact text and
 *            photo. Every new business starts here.
 *   auto     a post that passes every check (`checkPost`) is approved by the
 *            setting itself and queued. One that fails a check still waits
 *            for the owner, with the reason shown.
 *
 * Every switch is an audit row: from, to, who (the owner's account id, or an
 * operator's), and when. An auto approval names the audit row that turned
 * auto-post on, so each post that went out without a per-post approval can
 * be traced to the person who chose that.
 */

export const POSTING_MODES = ["approve", "auto"] as const;
export type PostingMode = (typeof POSTING_MODES)[number];
export const DEFAULT_POSTING_MODE: PostingMode = "approve";
export const isPostingMode = (v: unknown): v is PostingMode => typeof v === "string" && (POSTING_MODES as readonly string[]).includes(v);

export type PostingModeActorKind = "owner" | "operator";

export interface PostingModeChange {
  readonly id: string;
  readonly tenantSlug: string;
  readonly fromMode: PostingMode;
  readonly toMode: PostingMode;
  readonly changedBy: string;
  readonly changedByKind: PostingModeActorKind;
  readonly changedAt: Date;
}

/** The business's current mode, and the audit row that set it (null while it has never changed: the default). */
export interface PostingModeState {
  readonly mode: PostingMode;
  readonly changeId: string | null;
  readonly changedAt: Date | null;
}

export const DEFAULT_POSTING_MODE_STATE: PostingModeState = Object.freeze({ mode: DEFAULT_POSTING_MODE, changeId: null, changedAt: null });
