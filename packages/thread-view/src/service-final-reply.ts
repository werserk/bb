import {
  resolveServiceFinalReply,
  serviceFinalReplyTurnInputsFromEvents,
} from "@bb/domain";
import type { ThreadEventWithMetaLike } from "./accepted-client-request-context.js";

// The rule lives in @bb/domain so the event-ingest transaction in @bb/db can
// apply it too; every projection reads it from here.
export {
  SERVICE_FINAL_REPLY_EVENT_MAX_CHARS,
  SERVICE_FINAL_REPLY_REASONS,
  resolveServiceFinalReply,
  serviceFinalReplyEventText,
  serviceFinalReplyTurnInputsFromEvents,
  type ServiceFinalReply,
  type ServiceFinalReplyResolution,
  type ServiceFinalReplyTurnInput,
} from "@bb/domain";

/**
 * One entry per qualifying turn, silent ones included (`replySeq: null`).
 * Rows of an entry's turn are hidden by turn membership; only the `replySeq`
 * row is kept and presented as a post.
 */
export type ServiceFinalReplies = ReadonlyMap<
  string,
  { replySeq: number | null }
>;

/** Resolves every qualifying turn of a complete, in-memory thread log. */
export function resolveServiceFinalRepliesFromEvents(
  events: readonly ThreadEventWithMetaLike[],
): Map<string, { replySeq: number | null; text: string | null }> {
  const replies = new Map<
    string,
    { replySeq: number | null; text: string | null }
  >();
  const inputs = serviceFinalReplyTurnInputsFromEvents(
    [...events]
      .sort((a, b) => a.meta.seq - b.meta.seq)
      .map(({ event, meta }) => ({ event, seq: meta.seq })),
  );
  for (const [turnId, input] of inputs) {
    const resolution = resolveServiceFinalReply(input);
    if (!resolution.qualifies) continue;
    replies.set(turnId, {
      replySeq: resolution.reply?.seq ?? null,
      text: resolution.reply?.text ?? null,
    });
  }
  return replies;
}
