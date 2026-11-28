import { loadServiceFinalReplyTurnInput, type DbQueryConnection } from "@bb/db";
import { getThreadEventScopeTurnId } from "@bb/domain";
import {
  SERVICE_FINAL_REPLY_REASONS,
  resolveServiceFinalReply,
  type ThreadEventWithMeta,
} from "@bb/thread-view";

export interface ResolvedServiceFinalReply {
  replySeq: number | null;
  text: string | null;
}

/**
 * Turns that accepted at least one hidden request with a final-reply reason,
 * read from the thread's service-turn context rows. Only these can qualify.
 */
function candidateTurnIds(
  contextEvents: readonly ThreadEventWithMeta[],
): Set<string> {
  const replyRequestIds = new Set<string>();
  for (const { event } of contextEvents) {
    if (
      event.type === "client/turn/requested" &&
      event.serviceTurn?.visibility === "hidden" &&
      SERVICE_FINAL_REPLY_REASONS.has(event.serviceTurn.reason)
    )
      replyRequestIds.add(event.requestId);
  }
  const turnIds = new Set<string>();
  for (const { event } of contextEvents) {
    if (event.type !== "turn/input/accepted") continue;
    const turnId = getThreadEventScopeTurnId(event.scope);
    if (turnId !== undefined && replyRequestIds.has(event.clientRequestId))
      turnIds.add(turnId);
  }
  return turnIds;
}

/** The turn ids a set of loaded events touches. */
export function turnIdsOfEvents(
  events: readonly ThreadEventWithMeta[],
): Set<string> {
  const turnIds = new Set<string>();
  for (const { event } of events) {
    const turnId = getThreadEventScopeTurnId(event.scope);
    if (turnId !== undefined) turnIds.add(turnId);
  }
  return turnIds;
}

/**
 * Resolves the final reply of every qualifying turn among `turnIds`, silent
 * ones included, each from its whole stored turn rather than from the loaded
 * window, so every surface and page cut agrees on one answer per turn.
 */
export function loadServiceFinalReplies(
  db: DbQueryConnection,
  args: {
    threadId: string;
    contextEvents: readonly ThreadEventWithMeta[];
    turnIds: ReadonlySet<string>;
  },
): Map<string, ResolvedServiceFinalReply> {
  const replies = new Map<string, ResolvedServiceFinalReply>();
  for (const turnId of candidateTurnIds(args.contextEvents)) {
    if (!args.turnIds.has(turnId)) continue;
    const resolution = resolveServiceFinalReply(
      loadServiceFinalReplyTurnInput(db, args.threadId, turnId),
    );
    if (!resolution.qualifies) continue;
    replies.set(turnId, {
      replySeq: resolution.reply?.seq ?? null,
      text: resolution.reply?.text ?? null,
    });
  }
  return replies;
}
