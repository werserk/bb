import { turnScope } from "@bb/domain";
import type { DbConnection } from "../../src/connection.js";
import {
  appendDaemonEventsInTransaction,
  type AppendDaemonEventInput,
} from "../../src/data/events.js";
import {
  applyServiceFinalReplyAttentionInTransaction,
  loadServiceFinalReplyTurnInput,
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
