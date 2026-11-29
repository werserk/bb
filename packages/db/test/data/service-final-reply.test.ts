import { describe, expect, it } from "vitest";
import {
  encodeClientTurnRequestIdNumber,
  resolveServiceFinalReply,
  serviceFinalReplyTurnInputsFromEvents,
  threadScope,
  turnScope,
  type ThreadEvent,
  type ThreadEventItem,
} from "@bb/domain";
import { noopNotifier } from "../../src/notifier.js";
import { createProject } from "../../src/data/projects.js";
import { upsertHost } from "../../src/data/hosts.js";
import { archiveThread, createThread, getThread } from "../../src/data/threads.js";
import {
  appendDaemonEventsInTransaction,
  type AppendDaemonEventInput,
} from "../../src/data/events.js";
import {
  applyServiceFinalReplyAttentionInTransaction,
  loadServiceFinalReplyTurnInput,
} from "../../src/data/service-final-reply.js";
import { deriveStoredEventItemFields } from "../../src/stored-event-item-fields.js";
import { createMigratedConnection } from "../../src/testing.js";

const TURN = "turn-1";
const REQUEST_ID = encodeClientTurnRequestIdNumber({ value: 1 });
const OWNER_POST = {
  ownerPost: true,
  label: { pending: "Posting", completed: "Posted" },
  icon: { glyph: "MessageSquare" },
};

function setup() {
  const db = createMigratedConnection();
  const host = upsertHost(db, noopNotifier, { name: "test-host" });
  const { project } = createProject(db, noopNotifier, {
    name: "p",
    source: { type: "local_path", hostId: host.id, path: "/tmp/p" },
  });
  const thread = createThread(db, noopNotifier, {
    status: "idle",
    projectId: project.id,
    providerId: "codex",
  });
  return { db, thread };
}

/** Builds the events of one thread; each helper returns a ThreadEvent. */
function events(threadId: string) {
  const turn = { threadId, scope: turnScope(TURN), providerThreadId: "p-1" };
  const item = (
    type: "item/started" | "item/completed",
    value: ThreadEventItem,
  ): ThreadEvent => ({ ...turn, type, item: value }) as ThreadEvent;
  return {
    request: (reason: string, requestId: string = REQUEST_ID): ThreadEvent =>
      ({
        threadId,
        scope: threadScope(),
        type: "client/turn/requested",
        requestId,
        serviceTurn: {
          version: 1,
          visibility: "hidden",
          reason,
          origin: { pluginId: "wprojects", senderThreadId: "thr_d" },
        },
      }) as unknown as ThreadEvent,
    started: (): ThreadEvent => ({ ...turn, type: "turn/started" }),
    accepted: (requestId: string = REQUEST_ID): ThreadEvent =>
      ({
        ...turn,
        type: "turn/input/accepted",
        clientRequestId: requestId,
      }) as ThreadEvent,
    completed: (status: "completed" | "interrupted" = "completed") =>
      ({ ...turn, type: "turn/completed", status }) as ThreadEvent,
    text: (id: string, text: string, parentToolCallId?: string) =>
      item("item/completed", {
        type: "agentMessage",
        id,
        text,
        ...(parentToolCallId ? { parentToolCallId } : {}),
      }),
    textStarted: (id: string) =>
      item("item/started", { type: "agentMessage", id, text: "" }),
    delta: (id: string, delta: string): ThreadEvent =>
      ({
        ...turn,
        type: "item/agentMessage/delta",
        itemId: id,
        delta,
      }) as ThreadEvent,
    reasoning: (id: string) =>
      item("item/completed", {
        type: "reasoning",
        id,
        summary: [],
        content: ["thinking"],
      }),
    command: (id: string, phase: "item/started" | "item/completed") =>
      item(phase, {
        type: "commandExecution",
        id,
        command: "make",
        cwd: "/w",
        status: phase === "item/started" ? "pending" : "completed",
        approvalStatus: null,
      } as ThreadEventItem),
    tool: (
      id: string,
      phase: "item/started" | "item/completed",
      extra: Partial<Extract<ThreadEventItem, { type: "toolCall" }>> = {},
    ) =>
      item(phase, {
        type: "toolCall",
        id,
        tool: "mcp__bb__wprojects_post",
        arguments: {},
        status: phase === "item/started" ? "pending" : "completed",
        ...extra,
      }),
    background: (id: string): ThreadEvent =>
      item("item/started", {
        type: "backgroundTask",
        id,
        taskType: "local_bash",
        description: "watch",
        status: "pending",
        taskStatus: "running",
        skipTranscript: false,
        foreground: false,
      }),
    backgroundDone: (id: string): ThreadEvent =>
      ({
        threadId,
        scope: threadScope(),
        providerThreadId: "p-1",
        type: "item/backgroundTask/completed",
        item: {
          type: "backgroundTask",
          id,
          taskType: "local_bash",
          description: "watch",
          status: "completed",
          taskStatus: "completed",
          skipTranscript: false,
          foreground: false,
        },
      }) as ThreadEvent,
  };
}

function toInput(event: ThreadEvent): AppendDaemonEventInput {
  const { scope, type, threadId, ...data } = event;
  return {
    threadId,
    environmentId: null,
    providerThreadId:
      "providerThreadId" in event ? (event.providerThreadId ?? null) : null,
    scope,
    type,
    ...deriveStoredEventItemFields(event),
    data: JSON.stringify(data),
  };
}

function store(thread: { id: string }, db: ReturnType<typeof setup>["db"], list: ThreadEvent[]) {
  const inputs = list.map(toInput);
  const result = db.transaction((tx) => {
    const appended = appendDaemonEventsInTransaction(tx, inputs);
    return {
      appended,
      raised: applyServiceFinalReplyAttentionInTransaction(tx, inputs, appended),
    };
  });
  return result;
}

/** Events built before the thread exists; `resolveStored` rebinds them. */
const e = events("unbound");

function resolveStored(list: readonly ThreadEvent[]) {
  const { db, thread } = setup();
  const all = [
    e.request("direction-result"),
    e.started(),
    e.accepted(),
    ...list,
  ].map((event) => ({ ...event, threadId: thread.id }) as ThreadEvent);
  const { appended, raised } = store(thread, db, all);
  const input = loadServiceFinalReplyTurnInput(db, thread.id, TURN);
  const seqEvents = all.map((event, index) => ({
    event,
    seq: appended.acceptedEvents[index]!.sequence,
  }));
  return {
    db,
    thread,
    raised,
    input,
    inMemory: serviceFinalReplyTurnInputsFromEvents(seqEvents).get(TURN),
    resolution: resolveServiceFinalReply(input),
  };
}

describe("loadServiceFinalReplyTurnInput", () => {
  it.each([
    [
      "Claude: text, owner-post tool, different final text",
      () => [
        e.text("a1", "Checking"),
        e.tool("t1", "item/started", { presentation: OWNER_POST }),
        e.tool("t1", "item/completed", {
          presentation: OWNER_POST,
          arguments: { text: "Posted" },
        }),
        e.text("a2", "Done, the release is ready"),
        e.completed(),
      ],
      "Done, the release is ready",
    ],
    [
      "Claude: final identical to a successful post",
      () => [
        e.tool("t1", "item/completed", {
          presentation: OWNER_POST,
          arguments: { text: "Ready" },
        }),
        e.text("a1", "Ready"),
        e.completed(),
      ],
      null,
    ],
    [
      "Claude: final identical to a failed post",
      () => [
        e.tool("t1", "item/completed", {
          presentation: OWNER_POST,
          arguments: { text: "Ready" },
          status: "failed",
        }),
        e.text("a1", "Ready"),
        e.completed(),
      ],
      "Ready",
    ],
    [
      "Claude: background task ended thread-scoped before the final",
      () => [
        e.background("task:1"),
        e.backgroundDone("task:1"),
        e.text("a1", "Watcher finished"),
        e.completed(),
      ],
      "Watcher finished",
    ],
    [
      "Claude: background task still open at completion",
      () => [e.background("task:1"), e.text("a1", "Started"), e.completed()],
      null,
    ],
    [
      "Claude: subagent text after the final",
      () => [
        e.text("a1", "Top-level"),
        e.text("c1", "child", "agent-1"),
        e.completed(),
      ],
      "Top-level",
    ],
    [
      "Codex: streamed message, command, reasoning after the final",
      () => [
        e.command("c1", "item/started"),
        e.command("c1", "item/completed"),
        e.textStarted("a1"),
        e.delta("a1", "All "),
        e.delta("a1", "green"),
        e.text("a1", "All green"),
        e.reasoning("r1"),
        e.completed(),
      ],
      "All green",
    ],
    [
      "Codex: commentary before the last command",
      () => [
        e.textStarted("a1"),
        e.text("a1", "I'll check the build"),
        e.command("c1", "item/started"),
        e.command("c1", "item/completed"),
        e.completed(),
      ],
      null,
    ],
    [
      "ACP: tool started and ended, then the answer",
      () => [
        e.tool("t1", "item/started"),
        e.tool("t1", "item/completed"),
        e.textStarted("a1"),
        e.text("a1", "Answer"),
        e.completed(),
      ],
      "Answer",
    ],
    [
      "ACP: tool still open at completion",
      () => [e.text("a1", "Answer"), e.tool("t1", "item/started"), e.completed()],
      null,
    ],
  ] as const)("%s", (_name, build, expected) => {
    const result = resolveStored(build());
    expect(result.resolution).toEqual({
      qualifies: true,
      reply:
        expected === null
          ? null
          : expect.objectContaining({ text: expected }),
    });
    expect(result.input).toEqual(result.inMemory);
    result.db.$client.close();
  });

  it("reads no items for a turn that cannot qualify", () => {
    const { db, thread } = setup();
    const e2 = events(thread.id);
    store(thread, db, [
      e2.request("helper-result"),
      e2.started(),
      e2.accepted(),
      e2.text("a1", "Private"),
      e2.completed(),
    ]);
    const input = loadServiceFinalReplyTurnInput(db, thread.id, TURN);
    expect(input.items).toEqual([]);
    expect(resolveServiceFinalReply(input)).toEqual({ qualifies: false });
    db.$client.close();
  });

  it("does not qualify a turn that also accepted an ordinary request, with either request lookup", () => {
    const { db, thread } = setup();
    const e2 = events(thread.id);
    const ordinaryId = encodeClientTurnRequestIdNumber({ value: 2 });
    const { serviceTurn: _hidden, ...ordinary } = e2.request(
      "direction-result",
      ordinaryId,
    ) as ThreadEvent & { serviceTurn?: unknown };
    store(thread, db, [
      e2.request("direction-result"),
      ordinary as ThreadEvent,
      e2.started(),
      e2.accepted(),
      e2.accepted(ordinaryId),
      e2.text("a1", "Reply"),
      e2.completed(),
    ]);
    const hiddenOnly = (requestIds: readonly string[]) =>
      new Map(
        requestIds
          .filter((id) => id === REQUEST_ID)
          .map((id) => [
            id,
            { reason: "direction-result", visibility: "hidden" },
          ]),
      );
    for (const input of [
      loadServiceFinalReplyTurnInput(db, thread.id, TURN),
      loadServiceFinalReplyTurnInput(db, thread.id, TURN, hiddenOnly),
    ]) {
      expect(input.requests).toEqual([
        { serviceTurn: { reason: "direction-result", visibility: "hidden" } },
        { serviceTurn: null },
      ]);
      expect(resolveServiceFinalReply(input)).toEqual({ qualifies: false });
    }
    db.$client.close();
  });

  it("finds a turn's request behind a request queued after it", () => {
    const { db, thread } = setup();
    const e2 = events(thread.id);
    const queuedId = encodeClientTurnRequestIdNumber({ value: 3 });
    store(thread, db, [
      e2.request("direction-result"),
      e2.request("helper-result", queuedId),
      e2.started(),
      e2.accepted(),
      e2.text("a1", "Reply"),
      e2.completed(),
    ]);
    expect(
      resolveServiceFinalReply(
        loadServiceFinalReplyTurnInput(db, thread.id, TURN),
      ),
    ).toEqual({
      qualifies: true,
      reply: expect.objectContaining({ text: "Reply" }),
    });
    db.$client.close();
  });

  it("uses the first stored completion and ignores items after it", () => {
    const result = resolveStored([
      e.text("a1", "Done"),
      e.completed(),
      e.tool("late", "item/started"),
      e.completed(),
    ]);
    expect(result.resolution).toEqual({
      qualifies: true,
      reply: expect.objectContaining({ text: "Done" }),
    });
    result.db.$client.close();
  });
});

describe("applyServiceFinalReplyAttentionInTransaction", () => {
  it("raises once for a qualifying reply, also when the completion repeats in the batch", () => {
    const result = resolveStored([
      e.text("a1", "Reply"),
      e.completed(),
      e.completed(),
    ]);
    expect(result.raised).toHaveLength(1);
    expect(result.raised[0]).toMatchObject({
      turnId: TURN,
      reply: { text: "Reply" },
    });
    expect(getThread(result.db, result.thread.id)?.latestAttentionAt).toBe(
      result.raised[0]!.thread.latestAttentionAt,
    );
    const again = store(result.thread, result.db, [
      { ...e.completed(), threadId: result.thread.id } as ThreadEvent,
    ]);
    expect(again.raised).toEqual([]);
    result.db.$client.close();
  });

  it("raises nothing for an archived thread", () => {
    const { db, thread } = setup();
    archiveThread(db, noopNotifier, thread.id);
    const before = getThread(db, thread.id)?.latestAttentionAt;
    const e2 = events(thread.id);
    const { raised } = store(thread, db, [
      e2.request("direction-result"),
      e2.started(),
      e2.accepted(),
      e2.text("a1", "Reply"),
      e2.completed(),
    ]);
    expect(raised).toEqual([]);
    expect(getThread(db, thread.id)?.latestAttentionAt).toBe(before);
    db.$client.close();
  });
});
