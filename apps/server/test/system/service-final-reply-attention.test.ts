import {
  applyServiceFinalReplyAttentionInTransaction,
  archiveThread,
  events,
  getLatestThreadSequence,
  getThread,
  threads,
} from "@bb/db";
import {
  encodeClientTurnRequestIdNumber,
  threadScope,
  turnScope,
  type Thread,
  type ThreadEvent,
  type ThreadEventType,
} from "@bb/domain";
import {
  groupHostDaemonEvents,
  type HostDaemonEventEnvelope,
} from "@bb/host-daemon-contract";
import { threadTimelineResponseSchema } from "@bb/server-contract";
import { and, eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PluginThreadEventEmitter } from "../../src/services/plugins/plugin-service.js";
import { setPluginThreadEventEmitter } from "../../src/services/plugins/plugin-thread-events.js";
import { internalAuthHeaders } from "../helpers/commands.js";
import { readJson } from "../helpers/json.js";
import {
  seedEnvironment,
  seedEvent,
  seedHostSession,
  seedProjectWithSource,
  seedThread,
  seedThreadRuntimeState,
} from "../helpers/seed.js";
import { withTestHarness, type TestAppHarness } from "../helpers/test-app.js";

vi.mock("@bb/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@bb/db")>();
  return {
    ...actual,
    applyServiceFinalReplyAttentionInTransaction: vi.fn(
      actual.applyServiceFinalReplyAttentionInTransaction,
    ),
  };
});

const PROVIDER_THREAD_ID = "provider-final-reply";
const TURN = "turn-hidden";
const REQUEST_ID = encodeClientTurnRequestIdNumber({ value: 7 });
/** An attention time far in the past, so any raise is visible. */
const OLD_ATTENTION = 1;
const OWNER_POST = {
  ownerPost: true,
  label: { pending: "Posting", completed: "Posted" },
  icon: { glyph: "MessageSquare" },
};

afterEach(() => {
  setPluginThreadEventEmitter(undefined);
  vi.restoreAllMocks();
});

function recordOwnerPosts(
  emitThreadOwnerPost: PluginThreadEventEmitter["emitThreadOwnerPost"] = () =>
    undefined,
): { threadId: string; text: string }[] {
  const posts: { threadId: string; text: string }[] = [];
  const ignore = () => {};
  setPluginThreadEventEmitter({
    emitThreadEvents: ignore,
    emitTerminalInput: ignore,
    emitHostDeleted: ignore,
    emitEnvironmentRemoved: ignore,
    emitThreadCreated: ignore,
    emitThreadActive: ignore,
    emitThreadIdle: ignore,
    emitThreadFailed: ignore,
    emitThreadArchived: ignore,
    emitThreadDeleted: ignore,
    emitThreadRead: ignore,
    emitInteractionPending: ignore,
    emitMessageQueued: ignore,
    emitMessageDispatched: ignore,
    emitMessageCancelled: ignore,
    emitThreadUnarchived: ignore,
    emitThreadParentChanged: ignore,
    emitTurnFailed: ignore,
    emitThreadOwnerPost: (thread, text) => {
      posts.push({ threadId: thread.id, text });
      return emitThreadOwnerPost(thread, text);
    },
  } satisfies PluginThreadEventEmitter);
  return posts;
}

interface Seeded {
  environmentId: string;
  sessionId: string;
  thread: Thread;
}

/** A thread whose stored request asks for a hidden turn with `reason`. */
function seedHiddenRequestThread(
  harness: TestAppHarness,
  reason = "direction-result",
): Seeded {
  const { host, session } = seedHostSession(harness.deps, {
    id: "host-final-reply",
  });
  const { project } = seedProjectWithSource(harness.deps, {
    hostId: host.id,
    path: "/tmp/final-reply",
  });
  const environment = seedEnvironment(harness.deps, {
    hostId: host.id,
    projectId: project.id,
    path: "/tmp/final-reply",
    status: "ready",
  });
  const thread = seedThread(harness.deps, {
    projectId: project.id,
    environmentId: environment.id,
    status: "idle",
  });
  seedThreadRuntimeState(harness.deps, {
    environmentId: environment.id,
    providerThreadId: PROVIDER_THREAD_ID,
    threadId: thread.id,
  });
  seedEvent(harness.deps, {
    threadId: thread.id,
    environmentId: environment.id,
    scope: threadScope(),
    sequence: getLatestThreadSequence(harness.db, { threadId: thread.id }) + 1,
    type: "client/turn/requested",
    data: {
      direction: "outbound",
      requestId: REQUEST_ID,
      input: [{ type: "text", text: "Report from a direction", mentions: [] }],
      target: { kind: "new-turn" },
      execution: {
        model: "gpt-4o-mini",
        reasoningLevel: "medium",
        permissionMode: "full",
        serviceTier: "fast",
        source: "client/turn/requested",
      },
      initiator: "agent",
      senderThreadId: null,
      request: { method: "turn/start", params: {} },
      source: "tell",
      serviceTurn: {
        version: 1,
        visibility: "hidden",
        reason,
        origin: { pluginId: "wprojects", senderThreadId: "thr_direction" },
      },
    },
  });
  harness.db
    .update(threads)
    .set({ latestAttentionAt: OLD_ATTENTION })
    .where(eq(threads.id, thread.id))
    .run();
  return { environmentId: environment.id, sessionId: session.id, thread };
}

type TurnEvent = Omit<ThreadEvent, "threadId" | "providerThreadId" | "scope">;

function envelopes(
  threadId: string,
  list: readonly TurnEvent[],
): HostDaemonEventEnvelope[] {
  return list.map((event) => ({
    threadId,
    event: {
      ...event,
      threadId,
      providerThreadId: PROVIDER_THREAD_ID,
      scope: turnScope(TURN),
    } as ThreadEvent,
  }));
}

const turn = {
  started: (): TurnEvent => ({ type: "turn/started" }) as TurnEvent,
  accepted: (): TurnEvent =>
    ({ type: "turn/input/accepted", clientRequestId: REQUEST_ID }) as TurnEvent,
  text: (id: string, text: string): TurnEvent =>
    ({
      type: "item/completed",
      item: { type: "agentMessage", id, text },
    }) as TurnEvent,
  post: (id: string, text: string): TurnEvent =>
    ({
      type: "item/completed",
      item: {
        type: "toolCall",
        id,
        tool: "mcp__bb__wprojects_post",
        arguments: { text },
        status: "completed",
        presentation: OWNER_POST,
      },
    }) as TurnEvent,
  completed: (
    status: "completed" | "interrupted" | "failed" = "completed",
  ): TurnEvent => ({ type: "turn/completed", status }) as TurnEvent,
};

async function postEvents(
  harness: TestAppHarness,
  seeded: Seeded,
  list: readonly TurnEvent[],
): Promise<void> {
  const response = await harness.app.request("/internal/session/events", {
    method: "POST",
    headers: internalAuthHeaders(harness),
    body: JSON.stringify({
      sessionId: seeded.sessionId,
      eventGroups: groupHostDaemonEvents(envelopes(seeded.thread.id, list)),
    }),
  });
  expect(response.status).toBe(200);
}

function attentionOf(harness: TestAppHarness, threadId: string): number {
  return getThread(harness.db, threadId)!.latestAttentionAt;
}

describe("service final reply attention through the daemon events route", () => {
  it("raises attention and emits one ownerPost event for a qualifying turn", async () => {
    await withTestHarness(async (harness) => {
      const posts = recordOwnerPosts();
      const seeded = seedHiddenRequestThread(harness);
      const notify = vi.spyOn(harness.deps.hub, "notifyThread");
      await postEvents(harness, seeded, [
        turn.started(),
        turn.accepted(),
        turn.text("a1", "The release is ready"),
        turn.completed(),
      ]);
      expect(attentionOf(harness, seeded.thread.id)).toBeGreaterThan(
        OLD_ATTENTION,
      );
      expect(posts).toEqual([
        { threadId: seeded.thread.id, text: "The release is ready" },
      ]);
      expect(notify).toHaveBeenCalledWith(
        seeded.thread.id,
        ["read-state-changed"],
        expect.objectContaining({ projectId: seeded.thread.projectId }),
      );
    });
  });

  it("raises once when the same completion arrives twice in one batch", async () => {
    await withTestHarness(async (harness) => {
      const posts = recordOwnerPosts();
      const seeded = seedHiddenRequestThread(harness);
      await postEvents(harness, seeded, [
        turn.started(),
        turn.accepted(),
        turn.text("a1", "Reply"),
        turn.completed(),
        turn.completed(),
      ]);
      expect(posts).toHaveLength(1);
    });
  });

  it("raises nothing when the completion is redelivered in a later batch with fresh process state", async () => {
    await withTestHarness(async (harness) => {
      recordOwnerPosts();
      const seeded = seedHiddenRequestThread(harness);
      await postEvents(harness, seeded, [
        turn.started(),
        turn.accepted(),
        turn.text("a1", "Reply"),
        turn.completed(),
      ]);
      const raisedAt = attentionOf(harness, seeded.thread.id);
      // The rule keeps no in-memory state; a new emitter stands in for a
      // restarted process, and only the stored completion decides.
      const posts = recordOwnerPosts();
      await new Promise((resolve) => setTimeout(resolve, 5));
      await postEvents(harness, seeded, [turn.completed()]);
      expect(posts).toEqual([]);
      expect(attentionOf(harness, seeded.thread.id)).toBe(raisedAt);
    });
  });

  it("stores the batch and raises nothing when the final-reply step throws after a write", async () => {
    await withTestHarness(async (harness) => {
      const posts = recordOwnerPosts();
      const warn = vi.spyOn(harness.deps.logger, "warn");
      const seeded = seedHiddenRequestThread(harness);
      const actual = await vi.importActual<typeof import("@bb/db")>("@bb/db");
      vi.mocked(
        applyServiceFinalReplyAttentionInTransaction,
      ).mockImplementationOnce((...args) => {
        actual.applyServiceFinalReplyAttentionInTransaction(...args);
        throw new Error("final reply step failed");
      });
      await postEvents(harness, seeded, [
        turn.started(),
        turn.accepted(),
        turn.text("a1", "Reply"),
        turn.completed(),
      ]);
      const completions = harness.db
        .select()
        .from(events)
        .where(
          and(
            eq(events.threadId, seeded.thread.id),
            eq(events.type, "turn/completed"),
          ),
        )
        .all();
      expect(completions).toHaveLength(1);
      expect(attentionOf(harness, seeded.thread.id)).toBe(OLD_ATTENTION);
      expect(posts).toEqual([]);
      expect(warn).toHaveBeenCalledWith(
        expect.anything(),
        "Failed to raise attention for service final replies",
      );
    });
  });

  it("keeps the committed attention when the emit throws, and a redelivery emits nothing", async () => {
    await withTestHarness(async (harness) => {
      const failing = recordOwnerPosts(() => {
        throw new Error("plugin host stopped");
      });
      const warn = vi.spyOn(harness.deps.logger, "warn");
      const seeded = seedHiddenRequestThread(harness);
      await postEvents(harness, seeded, [
        turn.started(),
        turn.accepted(),
        turn.text("a1", "Reply"),
        turn.completed(),
      ]);
      expect(failing).toHaveLength(1);
      expect(attentionOf(harness, seeded.thread.id)).toBeGreaterThan(
        OLD_ATTENTION,
      );
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({ threadId: seeded.thread.id, turnId: TURN }),
        "Failed to emit the ownerPost event of a service final reply",
      );
      const posts = recordOwnerPosts();
      await postEvents(harness, seeded, [turn.completed()]);
      expect(posts).toEqual([]);
    });
  });

  it.each([
    [
      "an empty final reply",
      "direction-result",
      [turn.text("a1", "  ")],
      "completed",
    ],
    [
      "an interrupted turn",
      "direction-result",
      [turn.text("a1", "Reply")],
      "interrupted",
    ],
    ["a failed turn", "direction-result", [turn.text("a1", "Reply")], "failed"],
    [
      "another hidden reason",
      "helper-result",
      [turn.text("a1", "Reply")],
      "completed",
    ],
    [
      "a reply identical to a successful post",
      "direction-result",
      [turn.post("t1", "Ready"), turn.text("a1", "Ready")],
      "completed",
    ],
  ] as const)("raises nothing for %s", async (_name, reason, items, status) => {
    await withTestHarness(async (harness) => {
      const posts = recordOwnerPosts();
      const seeded = seedHiddenRequestThread(harness, reason);
      await postEvents(harness, seeded, [
        turn.started(),
        turn.accepted(),
        ...items,
        turn.completed(status),
      ]);
      expect(posts).toEqual([]);
      expect(attentionOf(harness, seeded.thread.id)).toBe(OLD_ATTENTION);
    });
  });

  it("raises nothing for an archived thread", async () => {
    await withTestHarness(async (harness) => {
      const posts = recordOwnerPosts();
      const seeded = seedHiddenRequestThread(harness);
      archiveThread(harness.db, harness.deps.hub, seeded.thread.id);
      const before = attentionOf(harness, seeded.thread.id);
      await postEvents(harness, seeded, [
        turn.started(),
        turn.accepted(),
        turn.text("a1", "Reply"),
        turn.completed(),
      ]);
      expect(posts).toEqual([]);
      expect(attentionOf(harness, seeded.thread.id)).toBe(before);
    });
  });

  it("cuts the event text of a 5000-character reply to 4000 and keeps the row full", async () => {
    await withTestHarness(async (harness) => {
      const posts = recordOwnerPosts();
      const seeded = seedHiddenRequestThread(harness);
      const long = "x".repeat(5000);
      await postEvents(harness, seeded, [
        turn.started(),
        turn.accepted(),
        turn.text("a1", long),
        turn.completed(),
      ]);
      expect(posts).toHaveLength(1);
      expect(Array.from(posts[0]!.text)).toHaveLength(4000);
      expect(posts[0]!.text.endsWith("…")).toBe(true);
      const response = await harness.app.request(
        `/api/v1/threads/${seeded.thread.id}/timeline`,
      );
      const timeline = threadTimelineResponseSchema.parse(
        await readJson(response),
      );
      const reply = timeline.rows.find(
        (row) =>
          row.kind === "conversation" &&
          row.role === "assistant" &&
          row.serviceReply === true,
      );
      expect(reply).toMatchObject({ text: long });
    });
  });

  it("raises nothing for a historical turn read through the timeline", async () => {
    await withTestHarness(async (harness) => {
      const posts = recordOwnerPosts();
      const seeded = seedHiddenRequestThread(harness);
      let sequence = getLatestThreadSequence(harness.db, {
        threadId: seeded.thread.id,
      });
      const stored = (type: ThreadEventType, data: Record<string, unknown>) => {
        sequence += 1;
        seedEvent(harness.deps, {
          threadId: seeded.thread.id,
          environmentId: seeded.environmentId,
          providerThreadId: PROVIDER_THREAD_ID,
          scope: turnScope(TURN),
          sequence,
          type,
          data,
        });
      };
      stored("turn/started", {});
      stored("turn/input/accepted", { clientRequestId: REQUEST_ID });
      stored("item/completed", {
        item: { type: "agentMessage", id: "a1", text: "Old reply" },
      });
      stored("turn/completed", { status: "completed" });
      const response = await harness.app.request(
        `/api/v1/threads/${seeded.thread.id}/timeline`,
      );
      const timeline = threadTimelineResponseSchema.parse(
        await readJson(response),
      );
      expect(
        timeline.rows.some(
          (row) =>
            row.kind === "conversation" &&
            row.role === "assistant" &&
            row.serviceReply === true &&
            row.text === "Old reply",
        ),
      ).toBe(true);
      expect(posts).toEqual([]);
      expect(attentionOf(harness, seeded.thread.id)).toBe(OLD_ATTENTION);
    });
  });
});
