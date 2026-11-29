import { turnScope } from "@bb/domain";
import type { DbConnection } from "../../src/connection.js";
import {
  appendDaemonEventsInTransaction,
  listStoredServiceTurnContextRows,
  type AppendDaemonEventInput,
} from "../../src/data/events.js";
import {
  applyServiceFinalReplyAttentionInTransaction,
  loadServiceFinalReplyTurnInput,
  readServiceFinalReplyRequests,
  type ServiceFinalReplyRequestLookup,
} from "../../src/data/service-final-reply.js";
import type { HistoryFixture } from "../../src/history-fixture.js";
import type { QueryCostCase } from "./case.js";

const FILE = "packages/db/src/data/service-final-reply.ts";

/**
 * Marks a turn's request as a hidden direction-result request, so the rule
 * reads the turn's items instead of stopping at the request check.
 */
function markDirectionResult(
  db: DbConnection,
  threadId: string,
  requestSequence: number,
): void {
  db.$client
    .prepare(
      `UPDATE events SET data = json_set(data, '$.serviceTurn', json(?))
       WHERE thread_id = ? AND sequence = ?`,
    )
    .run(
      JSON.stringify({
        version: 1,
        visibility: "hidden",
        reason: "direction-result",
        origin: { pluginId: "wprojects", senderThreadId: "thr_cost" },
      }),
      threadId,
      requestSequence,
    );
}

/** One turn in this many is a direction result, so their count grows with history. */
const DIRECTION_RESULT_EVERY = 50;

function directionResultTurns(fixture: HistoryFixture) {
  return fixture.turns.filter(
    (_turn, index) => index % DIRECTION_RESULT_EVERY === 0,
  );
}

/** The hidden requests of the context rows, as the server's timeline reads them. */
function contextRequestLookup(
  db: DbConnection,
  threadId: string,
): ServiceFinalReplyRequestLookup {
  const hidden = new Map<string, { reason: string; visibility: string }>();
  for (const row of listStoredServiceTurnContextRows(db, threadId)) {
    if (row.type !== "client/turn/requested") continue;
    const data = JSON.parse(row.data) as {
      requestId: string;
      serviceTurn?: { reason: string; visibility: string };
    };
    if (data.serviceTurn?.visibility === "hidden")
      hidden.set(data.requestId, data.serviceTurn);
  }
  return (requestIds) =>
    new Map(
      requestIds.flatMap((id) => {
        const serviceTurn = hidden.get(id);
        return serviceTurn === undefined ? [] : [[id, serviceTurn] as const];
      }),
    );
}

function lastTurn(fixture: HistoryFixture) {
  const turn = fixture.turns.at(-1);
  if (turn === undefined) throw new Error("Expected history turns");
  return turn;
}

function liveTurnCompletion(fixture: HistoryFixture): AppendDaemonEventInput {
  const { liveTurn } = fixture;
  return {
    data: JSON.stringify({
      providerThreadId: liveTurn.providerThreadId,
      status: "completed",
    }),
    environmentId: fixture.environmentId,
    itemId: null,
    itemKind: null,
    parentToolCallId: null,
    providerThreadId: liveTurn.providerThreadId,
    scope: turnScope(liveTurn.turnId),
    threadId: liveTurn.threadId,
    type: "turn/completed",
  };
}

export const SERVICE_FINAL_REPLY_COST_CASES: readonly QueryCostCase[] = [
  {
    name: `${FILE}#loadServiceFinalReplyTurnInput`,
    variant: "qualifying long turn",
    prepare: (db, fixture) =>
      markDirectionResult(
        db,
        fixture.threadId,
        lastTurn(fixture).requestSequence,
      ),
    run: (db, fixture) =>
      loadServiceFinalReplyTurnInput(
        db,
        fixture.threadId,
        lastTurn(fixture).turnId,
      ),
  },
  {
    name: `${FILE}#loadServiceFinalReplyTurnInput`,
    variant: "every qualifying turn of a thread",
    prepare: (db, fixture) => {
      for (const turn of directionResultTurns(fixture))
        markDirectionResult(db, fixture.threadId, turn.requestSequence);
    },
    run: (db, fixture) =>
      directionResultTurns(fixture).map((turn) =>
        loadServiceFinalReplyTurnInput(db, fixture.threadId, turn.turnId),
      ),
  },
  {
    name: `${FILE}#loadServiceFinalReplyTurnInput`,
    variant:
      "every qualifying turn of a thread, requests from the context rows",
    prepare: (db, fixture) => {
      for (const turn of directionResultTurns(fixture))
        markDirectionResult(db, fixture.threadId, turn.requestSequence);
    },
    run: (db, fixture) => {
      const lookup = contextRequestLookup(db, fixture.threadId);
      return directionResultTurns(fixture).map((turn) =>
        loadServiceFinalReplyTurnInput(
          db,
          fixture.threadId,
          turn.turnId,
          lookup,
        ),
      );
    },
  },
  {
    name: `${FILE}#readServiceFinalReplyRequests`,
    variant: "the requests of the last turn",
    run: (db, fixture) => {
      const turn = lastTurn(fixture);
      return readServiceFinalReplyRequests(
        db,
        fixture.threadId,
        [turn.requestId],
        turn.requestSequence + 1,
      );
    },
  },
  {
    name: `${FILE}#applyServiceFinalReplyAttentionInTransaction`,
    variant: "open long turn completes",
    prepare: (db, fixture) =>
      markDirectionResult(
        db,
        fixture.liveTurn.threadId,
        fixture.liveTurn.requestSequence,
      ),
    run: (db, fixture) =>
      db.transaction((tx) => {
        const inputs = [liveTurnCompletion(fixture)];
        return applyServiceFinalReplyAttentionInTransaction(
          tx,
          inputs,
          appendDaemonEventsInTransaction(tx, inputs),
        );
      }),
  },
];
