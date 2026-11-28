import { describe, expect, it } from "vitest";
import type { ThreadEventRow } from "@bb/domain";
import {
  createTimelineEventFactory,
  fromRows,
} from "./timeline-test-harness.js";
import {
  resolveServiceFinalRepliesFromEvents,
  serviceFinalReplyEventText,
} from "../src/service-final-reply.js";

const OWNER_POST = {
  ownerPost: true,
  label: { pending: "Posting", completed: "Posted" },
  icon: { glyph: "MessageSquare" },
} as const;

export function serviceTurnFixture(reason = "direction-result") {
  const e = createTimelineEventFactory({ threadId: "thread-1" });
  const request = e.clientTurnRequested({
    text: "Report from a direction",
    initiator: "agent",
  });
  request.data.serviceTurn = {
    version: 1,
    visibility: "hidden",
    reason,
    origin: { pluginId: "wprojects", senderThreadId: "thr_direction" },
  };
  const start: ThreadEventRow[] = [
    request,
    e.turnStarted(),
    e.inputAccepted({ clientRequestId: request.data.requestId }),
  ];
  const tool = (id: string) => [
    e.toolCallStarted({ itemId: id, arguments: {} }),
    e.toolCallCompleted({ itemId: id, arguments: {} }),
  ];
  const post = (text: string, status: "completed" | "failed" = "completed") =>
    e.toolCallCompleted({
      tool: "wprojects_post",
      arguments: { text },
      status,
      presentation: OWNER_POST,
    });
  return { e, request, start, tool, post };
}

/** The resolved reply text of turn-1, checking that `replySeq` names its row. */
function reply(rows: ThreadEventRow[]): string | null | undefined {
  const entry = resolveServiceFinalRepliesFromEvents(fromRows(rows)).get(
    "turn-1",
  );
  if (entry === undefined) return undefined;
  if (entry.replySeq === null) {
    expect(entry.text).toBeNull();
    return null;
  }
  const row = rows.find((candidate) => candidate.seq === entry.replySeq);
  expect(row?.type === "item/completed" && row.data.item).toMatchObject({
    type: "agentMessage",
    text: entry.text,
  });
  return entry.text;
}

describe("service final reply rule", () => {
  it("answer after a tool is the reply", () => {
    const { e, start, tool } = serviceTurnFixture();
    expect(
      reply([
        ...start,
        e.assistantCompleted({ text: "Checking" }),
        ...tool("t1"),
        e.assistantCompleted({ text: "Done, the release is ready" }),
        e.turnCompleted(),
      ]),
    ).toBe("Done, the release is ready");
  });

  it("commentary before the last tool is not a reply", () => {
    const { e, start, tool } = serviceTurnFixture();
    expect(
      reply([
        ...start,
        e.assistantCompleted({ text: "I'll check the build" }),
        ...tool("t1"),
        e.turnCompleted(),
      ]),
    ).toBeNull();
  });

  it.each(["", "   \n "])("empty or whitespace final %j is silent", (text) => {
    const { e, start } = serviceTurnFixture();
    expect(
      reply([...start, e.assistantCompleted({ text }), e.turnCompleted()]),
    ).toBeNull();
  });

  it("a turn with no assistant text is silent", () => {
    const { e, start, tool } = serviceTurnFixture();
    expect(reply([...start, ...tool("t1"), e.turnCompleted()])).toBeNull();
  });

  it("a question marker is not a reply", () => {
    const { e, start } = serviceTurnFixture();
    expect(
      reply([
        ...start,
        e.assistantCompleted({ text: '::question{id="qst_abcdefghij"}' }),
        e.turnCompleted(),
      ]),
    ).toBeNull();
  });

  it("an owner post after the text leaves only the post", () => {
    const { e, start, post } = serviceTurnFixture();
    expect(
      reply([
        ...start,
        e.assistantCompleted({ text: "Release is blocked" }),
        post("Release is blocked on your card"),
        e.turnCompleted(),
      ]),
    ).toBeNull();
  });

  it("a reply identical to a successful post is suppressed", () => {
    const { e, start, post } = serviceTurnFixture();
    expect(
      reply([
        ...start,
        post("Ready"),
        e.assistantCompleted({ text: "  Ready\n" }),
        e.turnCompleted(),
      ]),
    ).toBeNull();
  });

  it("a reply identical to a failed post is shown", () => {
    const { e, start, post } = serviceTurnFixture();
    expect(
      reply([
        ...start,
        post("Ready", "failed"),
        e.assistantCompleted({ text: "Ready" }),
        e.turnCompleted(),
      ]),
    ).toBe("Ready");
  });

  it("a reply different from a successful post is shown", () => {
    const { e, start, post } = serviceTurnFixture();
    expect(
      reply([
        ...start,
        post("Ready"),
        e.assistantCompleted({ text: "Also: please answer" }),
        e.turnCompleted(),
      ]),
    ).toBe("Also: please answer");
  });

  it("a delegation item after the text is silent", () => {
    const { e, start } = serviceTurnFixture();
    expect(
      reply([
        ...start,
        e.assistantCompleted({ text: "Delegating" }),
        e.delegationStarted({
          itemId: "d1",
          childRef: "thr_child",
          label: "child",
        }),
        e.delegationCompleted({
          itemId: "d1",
          childRef: "thr_child",
          label: "child",
        }),
        e.turnCompleted(),
      ]),
    ).toBeNull();
  });

  it("subagent text after the top-level message leaves the top-level message", () => {
    const { e, start } = serviceTurnFixture();
    expect(
      reply([
        ...start,
        e.assistantCompleted({ text: "Top-level answer" }),
        e.assistantCompleted({ text: "child text", parentToolCallId: "d1" }),
        e.reasoningCompleted({ text: "thinking" }),
        e.turnCompleted(),
      ]),
    ).toBe("Top-level answer");
  });

  it("an open background task at completion is silent", () => {
    const { e, start } = serviceTurnFixture();
    const task = e.toolCallStarted({ itemId: "bg", arguments: {} });
    const started: ThreadEventRow = {
      ...task,
      data: {
        ...task.data,
        item: {
          type: "backgroundTask",
          id: "task:bg",
          taskType: "local_bash",
          description: "watch",
          status: "pending",
          taskStatus: "running",
          skipTranscript: false,
          foreground: false,
        },
      },
    } as ThreadEventRow;
    expect(
      reply([
        ...start,
        started,
        e.assistantCompleted({ text: "Started the watcher" }),
        e.turnCompleted(),
      ]),
    ).toBeNull();
  });

  it.each(["interrupted", "failed"] as const)(
    "a %s turn does not qualify",
    (status) => {
      const { e, start } = serviceTurnFixture();
      expect(
        reply([
          ...start,
          e.assistantCompleted({ text: "Partial" }),
          e.turnCompleted({ status }),
        ]),
      ).toBeUndefined();
    },
  );

  it.each(["helper-result", "coordinator-background", "self-reminder"])(
    "reason %s does not qualify",
    (reason) => {
      const { e, start } = serviceTurnFixture(reason);
      expect(
        reply([
          ...start,
          e.assistantCompleted({ text: "Private" }),
          e.turnCompleted(),
        ]),
      ).toBeUndefined();
    },
  );

  it("an accepted owner steer disqualifies the turn", () => {
    const { e, start } = serviceTurnFixture();
    const steer = e.clientTurnRequested({
      text: "Owner steer",
      initiator: "user",
      target: { kind: "steer", expectedTurnId: "turn-1" },
    });
    expect(
      reply([
        ...start,
        steer,
        e.inputAccepted({ clientRequestId: steer.data.requestId }),
        e.assistantCompleted({ text: "Answer" }),
        e.turnCompleted(),
      ]),
    ).toBeUndefined();
  });

  it("a rejected owner steer leaves the turn qualifying", () => {
    const { e, start } = serviceTurnFixture();
    const steer = e.clientTurnRequested({
      text: "Owner steer",
      initiator: "user",
      target: { kind: "steer", expectedTurnId: "turn-1" },
    });
    expect(
      reply([
        ...start,
        steer,
        e.clientTurnRejected({ requestId: steer.data.requestId }),
        e.assistantCompleted({ text: "Answer" }),
        e.turnCompleted(),
      ]),
    ).toBe("Answer");
  });

  it("items after the first completion do not change the reply", () => {
    const { e, start, tool } = serviceTurnFixture();
    expect(
      reply([
        ...start,
        e.assistantCompleted({ text: "Done" }),
        e.turnCompleted(),
        ...tool("late"),
      ]),
    ).toBe("Done");
  });

  it("cuts the event text to 4000 characters", () => {
    const text = "x".repeat(5000);
    const cut = serviceFinalReplyEventText(text);
    expect(Array.from(cut)).toHaveLength(4000);
    expect(cut.endsWith("…")).toBe(true);
    expect(serviceFinalReplyEventText("short")).toBe("short");
  });
});
