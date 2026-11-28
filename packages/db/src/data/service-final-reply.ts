import {
  resolveServiceFinalReply,
  serviceFinalReplyTurnQualifies,
  type ServiceFinalReply,
  type ServiceFinalReplyTurnInput,
  type ServiceFinalReplyTurnItemEvent,
  type ServiceFinalReplyTurnRequest,
  type ThreadEventItemType,
  type ThreadEventTurnStatus,
  type ThreadEventType,
} from "@bb/domain";
import { and, asc, eq, gte, inArray, isNull, lt, lte, sql } from "drizzle-orm";
import type { DbQueryConnection, DbTransaction } from "../connection.js";
import { events, threads } from "../schema.js";
import {
  listStoredTurnRequestEventsForTurn,
  type AppendDaemonEventInput,
  type AppendDaemonEventsResult,
} from "./events.js";

/** Every per-turn read seeks (thread, turn, type), never a thread-wide range. */
const eventsByTurn = sql`${events} INDEXED BY events_thread_turn_type_item_sequence_idx`;

const TURN_ITEM_EVENT_TYPES = [
  "item/started",
  "item/completed",
  "item/backgroundTask/completed",
  "item/delegation/completed",
] as const satisfies readonly ThreadEventType[];

/** Terminal events a provider may store thread-scoped, after the item's turn. */
const THREAD_SCOPED_TERMINAL_EVENT_TYPES = [
  "item/backgroundTask/completed",
  "item/delegation/completed",
] as const satisfies readonly ThreadEventType[];

function parseRequestServiceTurn(
  data: string,
): ServiceFinalReplyTurnRequest["serviceTurn"] {
  try {
    const parsed: unknown = JSON.parse(data);
    const serviceTurn =
      typeof parsed === "object" && parsed !== null && "serviceTurn" in parsed
        ? parsed.serviceTurn
        : undefined;
    if (typeof serviceTurn !== "object" || serviceTurn === null) return null;
    const { reason, visibility } = serviceTurn as Record<string, unknown>;
    return typeof reason === "string" && typeof visibility === "string"
      ? { reason, visibility }
      : null;
  } catch {
    return null;
  }
}

function getFirstTurnCompletion(
  db: DbQueryConnection,
  threadId: string,
  turnId: string,
): ServiceFinalReplyTurnInput["completion"] {
  const row = db
    .select({
      sequence: sql<number>`${events.sequence}`,
      status: sql<ThreadEventTurnStatus>`json_extract(${events.data}, '$.status')`,
    })
    .from(eventsByTurn)
    .where(
      and(
        eq(events.threadId, threadId),
        eq(events.turnId, turnId),
        eq(events.type, "turn/completed"),
      ),
    )
    .orderBy(asc(events.sequence))
    .limit(1)
    .get();
  return row === undefined ? null : { seq: row.sequence, status: row.status };
}

/** Only the item fields the rule reads; outputs and results stay in SQLite. */
const itemEventFields = {
  sequence: sql<number>`${events.sequence}`,
  type: sql<ThreadEventType>`${events.type}`,
  itemId: sql<string | null>`${events.itemId}`,
  itemKind: sql<ThreadEventItemType | null>`${events.itemKind}`,
  text: sql<
    string | null
  >`CASE WHEN ${events.itemKind} = 'agentMessage' THEN json_extract(${events.data}, '$.item.text') END`,
  ownerPost: sql<
    number | null
  >`CASE WHEN ${events.itemKind} = 'toolCall' THEN json_extract(${events.data}, '$.item.presentation.ownerPost') END`,
  ownerPostText: sql<
    string | null
  >`CASE WHEN ${events.itemKind} = 'toolCall' AND json_type(${events.data}, '$.item.arguments.text') = 'text' THEN json_extract(${events.data}, '$.item.arguments.text') END`,
  itemStatus: sql<
    string | null
  >`CASE WHEN ${events.itemKind} = 'toolCall' THEN json_extract(${events.data}, '$.item.status') END`,
};

interface ItemEventRow {
  sequence: number;
  type: ThreadEventType;
  itemId: string | null;
  itemKind: ThreadEventItemType | null;
  text: string | null;
  ownerPost: number | null;
  ownerPostText: string | null;
  itemStatus: string | null;
}

function toItemEvent(row: ItemEventRow): ServiceFinalReplyTurnItemEvent | null {
  if (row.itemId === null || row.itemKind === null) return null;
  const phase = row.type === "item/started" ? "started" : "ended";
  const base = {
    seq: row.sequence,
    itemId: row.itemId,
    kind: row.itemKind,
    phase,
  } as const;
  if (phase === "ended" && row.itemKind === "agentMessage")
    return { ...base, text: row.text ?? "" };
  if (phase === "ended" && row.itemKind === "toolCall" && row.ownerPost === 1)
    return {
      ...base,
      ownerPost: {
        text: row.ownerPostText,
        succeeded: row.itemStatus === "completed",
      },
    };
  return base;
}

/**
 * The final-reply rule's input for one turn, read from the whole stored turn:
 * its accepted requests, its first `turn/completed`, and the lifecycle events
 * of its top-level items up to that completion. A turn that cannot qualify is
 * returned without items, so only qualifying turns read their items.
 */
export function loadServiceFinalReplyTurnInput(
  db: DbQueryConnection,
  threadId: string,
  turnId: string,
): ServiceFinalReplyTurnInput {
  const requests = listStoredTurnRequestEventsForTurn(db, {
    threadId,
    turnId,
  }).map((row) => ({ serviceTurn: parseRequestServiceTurn(row.data) }));
  const completion = getFirstTurnCompletion(db, threadId, turnId);
  if (completion === null || !serviceFinalReplyTurnQualifies({ completion, requests }))
    return { requests, completion, items: [] };
  const turnRows = db
    .select(itemEventFields)
    .from(eventsByTurn)
    .where(
      and(
        eq(events.threadId, threadId),
        eq(events.turnId, turnId),
        inArray(events.type, [...TURN_ITEM_EVENT_TYPES]),
        isNull(events.parentToolCallId),
        lte(events.sequence, completion.seq),
      ),
    )
    .all();
  const items = turnRows.flatMap((row) => toItemEvent(row) ?? []);
  const started = new Set(
    items.flatMap((item) => (item.phase === "started" ? [item.itemId] : [])),
  );
  const firstSeq = Math.min(...items.map((item) => item.seq));
  if (started.size > 0) {
    const threadRows = db
      .select(itemEventFields)
      .from(events)
      .where(
        and(
          eq(events.threadId, threadId),
          inArray(events.type, [...THREAD_SCOPED_TERMINAL_EVENT_TYPES]),
          isNull(events.turnId),
          isNull(events.parentToolCallId),
          gte(events.sequence, firstSeq),
          lte(events.sequence, completion.seq),
        ),
      )
      .all();
    for (const row of threadRows) {
      const item = toItemEvent(row);
      if (item !== null && started.has(item.itemId)) items.push(item);
    }
  }
  items.sort((a, b) => a.seq - b.seq);
  return { requests, completion, items };
}

export interface RaisedServiceFinalReply {
  thread: typeof threads.$inferSelect;
  turnId: string;
  reply: ServiceFinalReply;
}

function hasEarlierTurnCompletion(
  db: DbQueryConnection,
  args: { threadId: string; turnId: string; sequence: number },
): boolean {
  return (
    db
      .select({ sequence: sql<number>`${events.sequence}` })
      .from(eventsByTurn)
      .where(
        and(
          eq(events.threadId, args.threadId),
          eq(events.turnId, args.turnId),
          eq(events.type, "turn/completed"),
          lt(events.sequence, args.sequence),
        ),
      )
      .limit(1)
      .get() !== undefined
  );
}

/**
 * Raises the thread's attention for each turn whose first stored
 * `turn/completed` was inserted by this append and whose final reply is
 * visible, in the append's transaction. A repeated completion (same batch,
 * resend, restart) finds the earlier row and raises nothing. The caller
 * notifies and emits the `ownerPost` event for the returned turns after
 * commit; that event is at most once.
 */
export function applyServiceFinalReplyAttentionInTransaction(
  tx: DbTransaction,
  eventInputs: readonly AppendDaemonEventInput[],
  appendResult: Pick<
    AppendDaemonEventsResult,
    "acceptedEvents" | "insertedInputIndexes"
  >,
  now: number = Date.now(),
): RaisedServiceFinalReply[] {
  const raised: RaisedServiceFinalReply[] = [];
  appendResult.insertedInputIndexes.forEach((inputIndex, acceptedIndex) => {
    const input = eventInputs[inputIndex];
    const accepted = appendResult.acceptedEvents[acceptedIndex];
    if (
      input?.type !== "turn/completed" ||
      input.scope.kind !== "turn" ||
      input.parentToolCallId !== null ||
      accepted === undefined
    )
      return;
    const { threadId } = input;
    const { turnId } = input.scope;
    if (
      hasEarlierTurnCompletion(tx, {
        threadId,
        turnId,
        sequence: accepted.sequence,
      })
    )
      return;
    const resolution = resolveServiceFinalReply(
      loadServiceFinalReplyTurnInput(tx, threadId, turnId),
    );
    if (!resolution.qualifies || resolution.reply === null) return;
    const thread = tx
      .update(threads)
      .set({ latestAttentionAt: now, updatedAt: now })
      .where(
        and(
          eq(threads.id, threadId),
          isNull(threads.archivedAt),
          isNull(threads.deletedAt),
        ),
      )
      .returning()
      .get();
    if (thread !== undefined)
      raised.push({ thread, turnId, reply: resolution.reply });
  });
  return raised;
}
