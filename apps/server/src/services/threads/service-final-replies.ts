import {
  loadServiceFinalReplyTurnInput,
  type DbQueryConnection,
  type ServiceFinalReplyRequestLookup,
} from "@bb/db";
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

interface ServiceFinalReplyContext {
  /** Turns that accepted a hidden request with a final-reply reason. */
  candidateTurnIds: Set<string>;
  /** Every hidden request of the thread, the only ones that can qualify. */
  lookupRequests: ServiceFinalReplyRequestLookup;
}

/**
 * Reads the candidates and the hidden requests from the thread's service-turn
 * context rows, which hold every hidden request and its acceptances. A turn's
 * other accepted requests are not hidden, so they need no read.
 */
function serviceFinalReplyContext(
  contextEvents: readonly ThreadEventWithMeta[],
): ServiceFinalReplyContext {
  const hidden = new Map<string, { reason: string; visibility: string }>();
  for (const { event } of contextEvents) {
    if (
      event.type === "client/turn/requested" &&
      event.serviceTurn?.visibility === "hidden"
    )
      hidden.set(event.requestId, {
        reason: event.serviceTurn.reason,
        visibility: event.serviceTurn.visibility,
      });
  }
  const candidateTurnIds = new Set<string>();
  for (const { event } of contextEvents) {
    if (event.type !== "turn/input/accepted") continue;
    const turnId = getThreadEventScopeTurnId(event.scope);
    const serviceTurn = hidden.get(event.clientRequestId);
    if (
      turnId !== undefined &&
      serviceTurn !== undefined &&
      SERVICE_FINAL_REPLY_REASONS.has(serviceTurn.reason)
    )
      candidateTurnIds.add(turnId);
  }
  return {
    candidateTurnIds,
    lookupRequests: (requestIds) => {
      const found = new Map<string, { reason: string; visibility: string }>();
      for (const id of requestIds) {
        const serviceTurn = hidden.get(id);
        if (serviceTurn !== undefined) found.set(id, serviceTurn);
      }
      return found;
    },
  };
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
  const context = serviceFinalReplyContext(args.contextEvents);
  for (const turnId of context.candidateTurnIds) {
    if (!args.turnIds.has(turnId)) continue;
    const resolution = resolveServiceFinalReply(
      loadServiceFinalReplyTurnInput(
        db,
        args.threadId,
        turnId,
        context.lookupRequests,
      ),
    );
    if (!resolution.qualifies) continue;
    replies.set(turnId, {
      replySeq: resolution.reply?.seq ?? null,
      text: resolution.reply?.text ?? null,
    });
  }
  return replies;
}
