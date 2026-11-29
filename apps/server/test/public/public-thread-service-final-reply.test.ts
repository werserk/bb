import {
  getLatestThreadSequence,
  getThread,
  getThreadConversationOutlineRecord,
  upsertThreadConversationOutlineRecord,
} from "@bb/db";
import {
  encodeClientTurnRequestIdNumber,
  threadScope,
  turnScope,
  type ThreadEventType,
} from "@bb/domain";
import {
  threadConversationOutlineResponseSchema,
  threadMessageResponseSchema,
  threadTimelineResponseSchema,
  timelineTurnSummaryDetailsResponseSchema,
  type TimelineRow,
} from "@bb/server-contract";
import { describe, expect, it } from "vitest";
import { loadThreadConversationOutline } from "../../src/services/threads/timeline.js";
import type { AppDeps } from "../../src/types.js";
import { readJson } from "../helpers/json.js";
import { seedEvent, seedThreadFixture } from "../helpers/seed.js";
import { type TestAppHarness, withTestHarness } from "../helpers/test-app.js";

const OWNER_POST = {
  ownerPost: true,
  label: { pending: "Posting", completed: "Posted" },
  icon: { glyph: "MessageSquare" },
};

type Deps = Pick<AppDeps, "db" | "hub">;
interface Ids {
  threadId: string;
  environmentId: string;
}

/** Seeds events in order; each call takes the next sequence. */
function seeder(deps: Deps, ids: Ids) {
  let sequence = 0;
  const seed = (
    type: ThreadEventType,
    data: Record<string, unknown>,
    turnId: string | null,
  ): number => {
    sequence += 1;
    seedEvent(deps, {
      ...ids,
      ...(turnId === null ? {} : { providerThreadId: "provider-thread-1" }),
      scope: turnId === null ? threadScope() : turnScope(turnId),
      sequence,
      type,
      data,
    });
    return sequence;
  };
  const request = (
    requestId: number,
    text: string,
    extra: Record<string, unknown> = {},
  ) =>
    seed(
      "client/turn/requested",
      {
        direction: "outbound",
        requestId: encodeClientTurnRequestIdNumber({ value: requestId }),
        input: [{ type: "text", text, mentions: [] }],
        target: { kind: "new-turn" },
        execution: {
          model: "gpt-4o-mini",
          reasoningLevel: "medium",
          permissionMode: "full",
          serviceTier: "fast",
          source: "client/turn/requested",
        },
        initiator: "user",
        senderThreadId: null,
        request: { method: "turn/start", params: {} },
        source: "tell",
        ...extra,
      },
      null,
    );
  const serviceRequest = (requestId: number) =>
    request(requestId, "Report from a direction", {
      initiator: "agent",
      serviceTurn: {
        version: 1,
        visibility: "hidden",
        reason: "direction-result",
        origin: { pluginId: "wprojects", senderThreadId: "thr_direction" },
      },
    });
  const accepted = (turnId: string, requestId: number) =>
    seed(
      "turn/input/accepted",
      {
        clientRequestId: encodeClientTurnRequestIdNumber({ value: requestId }),
      },
      turnId,
    );
  const text = (turnId: string, id: string, value: string) =>
    seed(
      "item/completed",
      { item: { type: "agentMessage", id, text: value } },
      turnId,
    );
  const tool = (turnId: string, id: string, extra: object = {}) => {
    const item = {
      type: "toolCall",
      id,
      tool: "exec_command",
      arguments: {},
      ...extra,
    };
    seed("item/started", { item: { ...item, status: "pending" } }, turnId);
    return seed(
      "item/completed",
      { item: { ...item, status: "completed" } },
      turnId,
    );
  };
  return {
    request,
    serviceRequest,
    accepted,
    text,
    tool,
    started: (turnId: string) => seed("turn/started", {}, turnId),
    completed: (turnId: string) =>
      seed("turn/completed", { status: "completed" }, turnId),
    rejected: (requestId: number) =>
      seed(
        "client/turn/rejected",
        {
          requestId: encodeClientTurnRequestIdNumber({ value: requestId }),
          reason: "command_failed",
          message: "The command failed",
        },
        null,
      ),
    seed,
  };
}

/**
 * An owner turn, then a coordinator's hidden direction-result turn that posts
 * and then gives a different final reply, then another owner turn.
 */
function seedCoordinatorThread(deps: Deps, ids: Ids) {
  const s = seeder(deps, ids);
  s.request(101, "Owner question");
  s.started("turn-0");
  s.accepted("turn-0", 101);
  s.text("turn-0", "a-0", "Owner answer");
  s.completed("turn-0");
  const serviceStart = s.serviceRequest(102);
  s.started("turn-1");
  s.accepted("turn-1", 102);
  s.text("turn-1", "a-1", "Checking the direction");
  s.tool("turn-1", "post-1", {
    tool: "mcp__bb__wprojects_post",
    arguments: { text: "Release posted" },
    presentation: OWNER_POST,
  });
  const replySeq = s.text("turn-1", "a-2", "Also: the release is ready");
  const serviceEnd = s.completed("turn-1");
  s.request(103, "Next owner question");
  s.started("turn-2");
  s.accepted("turn-2", 103);
  s.text("turn-2", "a-3", "Next owner answer");
  s.completed("turn-2");
  return { replySeq, serviceStart, serviceEnd, turnId: "turn-1" };
}

/**
 * A hidden direction-result turn with a rejected owner steer, intermediate
 * text and then `final` as its last message.
 */
function seedRejectedSteerThread(deps: Deps, ids: Ids, final: string) {
  const s = seeder(deps, ids);
  const serviceStart = s.serviceRequest(201);
  s.started("turn-1");
  s.accepted("turn-1", 201);
  s.request(202, "Owner steer", {
    target: { kind: "steer", expectedTurnId: "turn-1" },
  });
  s.rejected(202);
  s.tool("turn-1", "tool-1");
  s.text("turn-1", "a-1", "Intermediate text");
  const replySeq = s.text("turn-1", "a-2", final);
  const serviceEnd = s.completed("turn-1");
  return { replySeq, serviceStart, serviceEnd, turnId: "turn-1" };
}

type ConversationRow = Extract<TimelineRow, { kind: "conversation" }>;

function conversationRows(rows: readonly TimelineRow[]): ConversationRow[] {
  return rows.flatMap((row) => {
    if (row.kind === "conversation") return [row];
    const nested =
      ("childRows" in row ? row.childRows : undefined) ??
      ("children" in row ? row.children : undefined) ??
      [];
    return conversationRows(nested);
  });
}

function marked(rows: readonly TimelineRow[]) {
  return conversationRows(rows)
    .filter((row) => row.role === "assistant" && row.serviceReply === true)
    .map((row) => ({ seq: row.messageSeq, text: row.text }));
}

type Harness = TestAppHarness;

async function get<T>(
  harness: Harness,
  path: string,
  schema: { parse: (value: unknown) => T },
): Promise<T> {
  const response = await harness.app.request(`/api/v1${path}`);
  expect(response.status, path).toBe(200);
  return schema.parse(await readJson(response));
}

/** Every timeline row across all pages, newest page first. */
async function allPages(harness: Harness, threadId: string) {
  const rows: TimelineRow[] = [];
  let query = "segmentLimit=1";
  for (let page = 0; page < 20; page += 1) {
    const timeline = await get(
      harness,
      `/threads/${threadId}/timeline?${query}`,
      threadTimelineResponseSchema,
    );
    rows.push(...timeline.rows);
    const cursor = timeline.timelinePage?.olderCursor;
    if (cursor === null || cursor === undefined) return rows;
    query = `segmentLimit=1&beforeAnchorSeq=${cursor.anchorSeq}&beforeAnchorId=${encodeURIComponent(cursor.anchorId)}`;
  }
  throw new Error("Timeline paging did not end");
}

async function surfaces(
  harness: Harness,
  threadId: string,
  fixture: { serviceStart: number; serviceEnd: number; turnId: string },
) {
  const window = await get(
    harness,
    `/threads/${threadId}/timeline`,
    threadTimelineResponseSchema,
  );
  const nested = await get(
    harness,
    `/threads/${threadId}/timeline?includeNestedRows=true`,
    threadTimelineResponseSchema,
  );
  const details = await get(
    harness,
    `/threads/${threadId}/timeline/turn-summary-details?turnId=${fixture.turnId}&sourceSeqStart=${fixture.serviceStart}&sourceSeqEnd=${fixture.serviceEnd}`,
    timelineTurnSummaryDetailsResponseSchema,
  );
  const outline = await get(
    harness,
    `/threads/${threadId}/conversation-outline`,
    threadConversationOutlineResponseSchema,
  );
  return {
    window: marked(window.rows),
    nested: marked(nested.rows),
    pages: marked(await allPages(harness, threadId)),
    details: marked(details.rows),
    outline: outline.items,
  };
}

describe("service final reply on every surface", () => {
  it("the timeline window, pages, turn details, messages and outline give the same reply", async () => {
    await withTestHarness(async (harness) => {
      const { environment, thread } = seedThreadFixture(harness);
      const ids = { threadId: thread.id, environmentId: environment.id };
      const fixture = seedCoordinatorThread(harness.deps, ids);
      const reply = [
        { seq: fixture.replySeq, text: "Also: the release is ready" },
      ];

      const result = await surfaces(harness, thread.id, fixture);
      expect(result.window).toEqual(reply);
      expect(result.nested).toEqual(reply);
      expect(result.pages).toEqual(reply);
      expect(result.details).toEqual(reply);
      expect(result.outline.map((item) => [item.role, item.preview])).toEqual([
        ["user", "Owner question"],
        ["assistant", "Owner answer"],
        ["assistant", "Also: the release is ready"],
        ["user", "Next owner question"],
        ["assistant", "Next owner answer"],
      ]);

      const message = await get(
        harness,
        `/threads/${thread.id}/messages/${fixture.replySeq}?before=1&after=1`,
        threadMessageResponseSchema,
      );
      expect(message.message).toMatchObject({
        role: "assistant",
        serviceReply: true,
        text: "Also: the release is ready",
      });
      expect(message.before.map((row) => row.text)).toEqual(["Owner answer"]);
      expect(message.after.map((row) => row.text)).toEqual([
        "Next owner question",
      ]);
    });
  });

  it("marks no reply for a hidden turn that also accepted an owner request", async () => {
    await withTestHarness(async (harness) => {
      const { environment, thread } = seedThreadFixture(harness);
      const s = seeder(harness.deps, {
        threadId: thread.id,
        environmentId: environment.id,
      });
      s.serviceRequest(301);
      s.request(302, "Owner steer");
      s.started("turn-1");
      s.accepted("turn-1", 301);
      s.accepted("turn-1", 302);
      s.text("turn-1", "a-1", "Reply to both");
      s.completed("turn-1");
      const window = await get(
        harness,
        `/threads/${thread.id}/timeline`,
        threadTimelineResponseSchema,
      );
      expect(marked(window.rows)).toEqual([]);
    });
  });

  it("rebuilds a stored version-2 outline", async () => {
    await withTestHarness(async (harness) => {
      const { environment, thread } = seedThreadFixture(harness);
      seedCoordinatorThread(harness.deps, {
        threadId: thread.id,
        environmentId: environment.id,
      });
      const path = `/threads/${thread.id}/conversation-outline`;
      await get(harness, path, threadConversationOutlineResponseSchema);
      const stored = getThreadConversationOutlineRecord(
        harness.deps.db,
        thread.id,
      );
      if (stored === null || stored === undefined)
        throw new Error("Expected a materialized outline");
      const key = JSON.parse(stored.projectionKey) as unknown[];
      // What a version-2 core stored for this thread: the same outline
      // without the reply, under a version-2 key.
      const storedItems = JSON.parse(stored.itemsJson) as { preview: string }[];
      upsertThreadConversationOutlineRecord(harness.deps.db, {
        threadId: thread.id,
        projectionKey: JSON.stringify([2, ...key.slice(1)]),
        itemsJson: JSON.stringify(
          storedItems.filter(
            (item) => item.preview !== "Also: the release is ready",
          ),
        ),
      });

      // The first read after a restart: no in-process cache, only the record.
      const current = getThread(harness.deps.db, thread.id)!;
      const outline = loadThreadConversationOutline(harness.deps.db, current, {
        outlineSequence: key[2] as number,
        ...(key[4] === null ? {} : { providerDisplayName: key[4] as string }),
        completedTurnDisplay: key[8] as "collapse" | "flat",
        includeClearedContextHistory: key[9] as boolean,
        includeService: key[10] as boolean,
        maxSeq: getLatestThreadSequence(harness.deps.db, {
          threadId: thread.id,
        }),
      });
      expect(outline.items.map((item) => item.preview)).toContain(
        "Also: the release is ready",
      );
    });
  });

  it.each([
    ["", []],
    ["Final reply", ["Final reply"]],
  ] as const)(
    "rejected steer with final %j gives the same result on every surface",
    async (final, expected) => {
      await withTestHarness(async (harness) => {
        const { environment, thread } = seedThreadFixture(harness);
        const fixture = seedRejectedSteerThread(
          harness.deps,
          { threadId: thread.id, environmentId: environment.id },
          final,
        );
        const reply = expected.map((text) => ({ seq: fixture.replySeq, text }));
        const result = await surfaces(harness, thread.id, fixture);
        expect(result.window).toEqual(reply);
        expect(result.nested).toEqual(reply);
        expect(result.pages).toEqual(reply);
        expect(result.details).toEqual(reply);
        // The outline lists a rejected steer after the turn's rows also with
        // includeService=true, where no service filtering runs; only the set
        // of items is compared here.
        expect(result.outline.map((item) => [item.role, item.preview])).toEqual(
          expect.arrayContaining([
            ["user", "Owner steer"],
            ...expected.map((text) => ["assistant", text]),
          ]),
        );
        expect(result.outline).toHaveLength(1 + expected.length);
        const window = await get(
          harness,
          `/threads/${thread.id}/timeline`,
          threadTimelineResponseSchema,
        );
        expect(
          conversationRows(window.rows).map((row) => [row.role, row.text]),
        ).toEqual([
          ["user", "Owner steer"],
          ...expected.map((text) => ["assistant", text]),
        ]);
      });
    },
  );
});
