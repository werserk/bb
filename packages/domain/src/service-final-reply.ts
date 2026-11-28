import { parseConversationQuestionMarker } from "./conversation-questions.js";
import type {
  ThreadEvent,
  ThreadEventItemType,
  ThreadEventTurnStatus,
} from "./provider-event.js";
import { SERVICE_TURN_REASONS } from "./service-turn.js";
import { getThreadEventScopeTurnId } from "./thread-event-scope.js";

/**
 * Service reasons whose completed hidden turns show their final reply to the
 * owner as a post. Every accepted request of the turn must carry one of them.
 */
export const SERVICE_FINAL_REPLY_REASONS: ReadonlySet<string> = new Set([
  SERVICE_TURN_REASONS.directionResult,
]);

/** Longest text carried by the `ownerPost` plugin event for a final reply. */
export const SERVICE_FINAL_REPLY_EVENT_MAX_CHARS = 4000;

/** Item kinds that may follow the final reply without disqualifying it. */
const NON_WORK_ITEM_KINDS: ReadonlySet<ThreadEventItemType> = new Set([
  "agentMessage",
  "reasoning",
  "userMessage",
]);

export interface ServiceFinalReplyTurnRequest {
  /** The request's service descriptor; null for an ordinary request. */
  serviceTurn: { reason: string; visibility: string } | null;
}

/** One lifecycle event of a top-level item of the turn. */
export interface ServiceFinalReplyTurnItemEvent {
  seq: number;
  itemId: string;
  kind: ThreadEventItemType;
  phase: "started" | "ended";
  /** The message text of an ended assistant message. */
  text?: string;
  /** The `text` argument and outcome of an ended owner-post tool call. */
  ownerPost?: { text: string | null; succeeded: boolean };
}

/**
 * Everything the final-reply rule reads about one turn, taken from the whole
 * stored turn, never from a loaded window. `items` holds only top-level items
 * (no `parentToolCallId`) and only events stored at or before `completion`.
 */
export interface ServiceFinalReplyTurnInput {
  requests: readonly ServiceFinalReplyTurnRequest[];
  /** The turn's first stored `turn/completed`, or null while it runs. */
  completion: { seq: number; status: ThreadEventTurnStatus } | null;
  items: readonly ServiceFinalReplyTurnItemEvent[];
}

export interface ServiceFinalReply {
  seq: number;
  itemId: string;
  text: string;
}

export type ServiceFinalReplyResolution =
  | { qualifies: false }
  | { qualifies: true; reply: ServiceFinalReply | null };

/**
 * A turn qualifies when it completed normally and every accepted request is a
 * hidden service request with a final-reply reason.
 */
export function serviceFinalReplyTurnQualifies(
  input: Pick<ServiceFinalReplyTurnInput, "completion" | "requests">,
): boolean {
  return (
    input.completion?.status === "completed" &&
    input.requests.length > 0 &&
    input.requests.every(
      ({ serviceTurn }) =>
        serviceTurn !== null &&
        serviceTurn.visibility === "hidden" &&
        SERVICE_FINAL_REPLY_REASONS.has(serviceTurn.reason),
    )
  );
}

/**
 * The final reply of a qualifying turn: its last top-level assistant message,
 * only when nothing but messages or reasoning follows it, every top-level item
 * ended, and it does not repeat a successful owner post of the same turn.
 * When any condition fails the turn shows nothing; an earlier message never
 * takes the last one's place.
 */
export function resolveServiceFinalReply(
  input: ServiceFinalReplyTurnInput,
): ServiceFinalReplyResolution {
  if (!serviceFinalReplyTurnQualifies(input)) return { qualifies: false };
  return { qualifies: true, reply: finalReplyOf(input.items) };
}

function finalReplyOf(
  items: readonly ServiceFinalReplyTurnItemEvent[],
): ServiceFinalReply | null {
  let last: ServiceFinalReplyTurnItemEvent | null = null;
  for (const item of items) {
    if (
      item.kind === "agentMessage" &&
      item.phase === "ended" &&
      (last === null || item.seq > last.seq)
    )
      last = item;
  }
  if (last === null) return null;
  const text = last.text ?? "";
  const trimmed = text.trim();
  if (trimmed.length === 0 || parseConversationQuestionMarker(text) !== null)
    return null;
  const started = new Set<string>();
  const ended = new Set<string>();
  for (const item of items) {
    if (item.seq > last.seq && !NON_WORK_ITEM_KINDS.has(item.kind)) return null;
    (item.phase === "started" ? started : ended).add(item.itemId);
    if (
      item.ownerPost?.succeeded === true &&
      item.ownerPost.text?.trim() === trimmed
    )
      return null;
  }
  for (const itemId of started) if (!ended.has(itemId)) return null;
  return { seq: last.seq, itemId: last.itemId, text };
}

/** The reply text carried by the `ownerPost` plugin event. */
export function serviceFinalReplyEventText(text: string): string {
  const chars = Array.from(text);
  if (chars.length <= SERVICE_FINAL_REPLY_EVENT_MAX_CHARS) return text;
  return `${chars.slice(0, SERVICE_FINAL_REPLY_EVENT_MAX_CHARS - 1).join("")}…`;
}

const TERMINAL_ITEM_EVENT_TYPES: ReadonlySet<ThreadEvent["type"]> = new Set([
  "item/completed",
  "item/backgroundTask/completed",
  "item/delegation/completed",
]);

/** The lifecycle event of a top-level item, or null for anything else. */
export function serviceFinalReplyItemEvent(
  event: ThreadEvent,
  seq: number,
): ServiceFinalReplyTurnItemEvent | null {
  if (
    event.type !== "item/started" &&
    !TERMINAL_ITEM_EVENT_TYPES.has(event.type)
  )
    return null;
  if (!("item" in event)) return null;
  const item = event.item;
  if (item.parentToolCallId !== undefined) return null;
  const phase = event.type === "item/started" ? "started" : "ended";
  const base = { seq, itemId: item.id, kind: item.type, phase } as const;
  if (phase === "ended" && item.type === "agentMessage")
    return { ...base, text: item.text };
  if (
    phase === "ended" &&
    item.type === "toolCall" &&
    item.presentation?.ownerPost === true
  ) {
    const text = item.arguments?.["text"];
    return {
      ...base,
      ownerPost: {
        text: typeof text === "string" ? text : null,
        succeeded: item.status === "completed",
      },
    };
  }
  return base;
}

interface SeqEvent {
  event: ThreadEvent;
  seq: number;
}

/**
 * Builds the rule's input for every turn that may qualify, from a complete,
 * sequence-ordered thread log. A thread-scoped terminal event (a background
 * task or a background delegation ending) belongs to the turn that started
 * the item.
 */
export function serviceFinalReplyTurnInputsFromEvents(
  events: readonly SeqEvent[],
): Map<string, ServiceFinalReplyTurnInput> {
  const requests = new Map<string, ServiceFinalReplyTurnRequest>();
  const accepted = new Map<string, Set<string>>();
  const completions = new Map<
    string,
    NonNullable<ServiceFinalReplyTurnInput["completion"]>
  >();
  const items = new Map<string, ServiceFinalReplyTurnItemEvent[]>();
  const itemTurns = new Map<string, string>();
  for (const { event, seq } of events) {
    if (event.type === "client/turn/requested") {
      const serviceTurn = event.serviceTurn;
      requests.set(event.requestId, {
        serviceTurn:
          serviceTurn === undefined
            ? null
            : {
                reason: serviceTurn.reason,
                visibility: serviceTurn.visibility,
              },
      });
      continue;
    }
    const turnId = getThreadEventScopeTurnId(event.scope);
    if (event.type === "turn/input/accepted" && turnId !== undefined) {
      const ids = accepted.get(turnId) ?? new Set<string>();
      ids.add(event.clientRequestId);
      accepted.set(turnId, ids);
      continue;
    }
    if (event.type === "turn/completed" && turnId !== undefined) {
      if (!completions.has(turnId))
        completions.set(turnId, { seq, status: event.status });
      continue;
    }
    const item = serviceFinalReplyItemEvent(event, seq);
    if (item === null) continue;
    const owner = turnId ?? itemTurns.get(item.itemId);
    if (owner === undefined) continue;
    if (item.phase === "started") itemTurns.set(item.itemId, owner);
    const completion = completions.get(owner);
    if (completion !== undefined && seq > completion.seq) continue;
    const turnItems = items.get(owner) ?? [];
    turnItems.push(item);
    items.set(owner, turnItems);
  }
  const inputs = new Map<string, ServiceFinalReplyTurnInput>();
  for (const [turnId, requestIds] of accepted) {
    const turnRequests: ServiceFinalReplyTurnRequest[] = [];
    for (const requestId of requestIds) {
      const request = requests.get(requestId);
      if (request === undefined) break;
      turnRequests.push(request);
    }
    if (turnRequests.length < requestIds.size) continue;
    inputs.set(turnId, {
      requests: turnRequests,
      completion: completions.get(turnId) ?? null,
      items: items.get(turnId) ?? [],
    });
  }
  return inputs;
}
