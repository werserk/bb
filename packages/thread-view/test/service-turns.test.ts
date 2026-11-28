import { formatThreadTimelineText } from "../src/format-timeline-text.js";
import { describe, expect, it } from "vitest";
import type { ThreadEventRow } from "@bb/domain";
import {
  createTimelineEventFactory,
  fromRows,
} from "./timeline-test-harness.js";
import { EMPTY_ACCEPTED_CLIENT_REQUEST_CONTEXT } from "../src/accepted-client-request-context.js";
import { buildThreadTimelineFromEvents } from "../src/build-thread-timeline.js";
import { resolveServiceFinalRepliesFromEvents } from "../src/service-final-reply.js";

const options = {
  completedTurnDisplay: "collapse",
  includeDiagnosticOperations: false,
  isLatestPage: true,
  includeNestedRows: false,
  omitSettledDelegationChildRows: false,
  summarizeShellCommands: true,
  threadStatus: "active",
  threadName: "",
  workspaceRoot: null,
} as const;
const reasons = [
  "coordinator-background",
  "helper-result",
  "direction-result",
  "self-reminder",
  "future-rotation-seed",
] as const;
function fixture(reason: (typeof reasons)[number]) {
  const e = createTimelineEventFactory({ threadId: "thread-1" });
  const request = e.clientTurnRequested({
    text: "ordinary wording",
    initiator: "agent",
  });
  request.data.serviceTurn = {
    version: 1,
    visibility: "hidden",
    reason,
    origin: { pluginId: "wprojects", senderThreadId: "helper" },
  };
  return {
    e,
    request,
    rows: [
      request,
      e.turnStarted(),
      e.inputAccepted({ clientRequestId: request.data.requestId }),
      e.assistantCompleted({ text: "private reply" }),
      e.commandCompleted({ command: "secret details" }),
      e.planStepsCompleted({
        steps: [{ step: "private plan", status: "active" }],
      }),
    ],
  };
}
function timeline(
  events: ThreadEventRow[],
  includeService = false,
  threadStatus: "active" | "idle" = "idle",
) {
  return buildThreadTimelineFromEvents({
    acceptedClientRequestContext: EMPTY_ACCEPTED_CLIENT_REQUEST_CONTEXT,
    contextWindowEvents: [],
    events: fromRows(events),
    options: { ...options, includeService, threadStatus },
  });
}
describe("service presentation", () => {
  it.each(reasons)(
    "hides %s input, reply, tools and plans, including when opened mid-turn",
    (reason) => {
      const { rows } = fixture(reason);
      const hidden = timeline(rows);
      expect(hidden.rows).toEqual([]);
      expect(hidden.pendingTodos).toBeNull();
      expect(hidden.activeThinking).toBeNull();
      expect(hidden.serviceTurn).toEqual({ busy: false, failed: false });
      expect(timeline(rows, true).rows.length).toBeGreaterThan(0);
    },
  );
  it("renders a successful typed owner post standalone without leaking adjacent replies", () => {
    const { e, rows } = fixture("direction-result");
    const result = timeline([
      ...rows,
      e.toolCallCompleted({
        tool: "arbitrary",
        arguments: { text: "Public post" },
        presentation: {
          ownerPost: true,
          label: { pending: "Posting", completed: "Posted" },
          icon: { glyph: "MessageSquare" },
        },
      }),
    ]);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      kind: "work",
      workKind: "tool",
      presentation: {
        ownerPost: true,
        label: { pending: "Posting", completed: "Posted" },
        icon: { glyph: "MessageSquare" },
      },
    });
  });
  it("does not classify content that looks like a service message", () => {
    const { rows } = fixture("self-reminder");
    const request = rows[0];
    if (request?.type === "client/turn/requested")
      delete request.data.serviceTurn;
    expect(timeline(rows).rows.length).toBeGreaterThan(0);
  });
  it("keeps a native approval standalone", () => {
    const { e, rows } = fixture("self-reminder");
    const result = timeline([...rows, e.permissionGrantLifecycle()]);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      kind: "work",
      workKind: "approval",
    });
  });
  it("hides events before input acceptance, then shows the next owner turn", () => {
    const { e, request } = fixture("helper-result");
    const serviceStart = e.turnStarted();
    const privateReply = e.assistantCompleted({
      text: "Private before acceptance",
    });
    const owner = e.clientTurnRequested({
      text: "Owner next",
      initiator: "user",
    });
    const result = timeline([
      request,
      serviceStart,
      privateReply,
      owner,
      e.turnStarted({ turnId: "owner" }),
      e.inputAccepted({
        clientRequestId: owner.data.requestId,
        turnId: "owner",
      }),
      e.assistantCompleted({ text: "Owner reply", turnId: "owner" }),
    ]);
    const text = JSON.stringify(result.rows);
    expect(text).not.toContain("Private before acceptance");
    expect(text).toContain("Owner reply");
  });
});

it("shows live service work while retaining hidden service input and replies", () => {
  const { rows } = fixture("self-reminder");
  const live = timeline(rows, false, "active");
  expect(live.rows.some((row) => row.kind === "work")).toBe(true);
  expect(JSON.stringify(live.rows)).toContain("secret details");
  expect(JSON.stringify(live.rows)).not.toContain("private reply");
  expect(JSON.stringify(live.rows)).not.toContain("ordinary wording");
});
it("keeps an owner steer visible inside a service turn before acceptance", () => {
  const { e, rows } = fixture("self-reminder");
  const owner = e.clientTurnRequested({
    text: "Owner steer",
    initiator: "user",
    target: { kind: "steer", expectedTurnId: "turn-1" },
  });
  expect(
    JSON.stringify(timeline([...rows, owner], false, "active").rows),
  ).toContain("Owner steer");
});

it("keeps native elapsed-time bounds even before the first service tool", () => {
  const { e, request } = fixture("self-reminder");
  const start = e.turnStarted();
  const live = timeline(
    [
      request,
      start,
      e.inputAccepted({ clientRequestId: request.data.requestId }),
    ],
    false,
    "active",
  );
  expect(live.rows).toEqual([
    expect.objectContaining({
      kind: "turn",
      status: "pending",
      startedAt: start.createdAt,
      completedAt: null,
    }),
  ]);
});

it("shows the reply to an accepted owner steer in the same provider turn", () => {
  const { e, rows } = fixture("self-reminder");
  const owner = e.clientTurnRequested({
    text: "Owner steer",
    initiator: "user",
    target: { kind: "steer", expectedTurnId: "turn-1" },
  });
  const result = timeline(
    [
      ...rows,
      owner,
      e.inputAccepted({ clientRequestId: owner.data.requestId }),
      e.assistantCompleted({ text: "Owner answer" }),
    ],
    false,
    "active",
  );
  expect(JSON.stringify(result.rows)).toContain("Owner answer");
  expect(JSON.stringify(result.rows)).not.toContain("private reply");
});

it("does not expose live service reasoning text", () => {
  const { e, rows } = fixture("self-reminder");
  const events = [
    ...rows,
    e.reasoningStarted({ itemId: "thinking" }),
    e.reasoningDelta({
      itemId: "thinking",
      delta: "private service reasoning\n",
    }),
  ];
  const live = timeline(events, false, "active");
  expect(JSON.stringify(live.activeThinking)).not.toContain(
    "private service reasoning",
  );
  expect(JSON.stringify(live.rows)).not.toContain("private service reasoning");
  expect(timeline(events, true, "active").activeThinking?.text).toContain(
    "private service reasoning",
  );
});

it.each([false, true])(
  "bounds service activity to the latest root turn (interrupted=%s)",
  (interrupted) => {
    const { e, rows } = fixture("self-reminder");
    const owner = e.clientTurnRequested({
      text: "Owner next",
      initiator: "user",
    });
    const result = timeline(
      [
        ...rows,
        ...(interrupted ? [e.systemThreadInterrupted()] : []),
        owner,
        e.turnStarted({ turnId: "owner-next" }),
        e.inputAccepted({
          clientRequestId: owner.data.requestId,
          turnId: "owner-next",
        }),
      ],
      false,
      "active",
    );
    expect(JSON.stringify(result.rows)).not.toContain("service-activity:");
    expect(JSON.stringify(result.rows)).not.toContain("secret details");
  },
);

it("clears live service activity on interruption even without a completed event", () => {
  const { e, rows } = fixture("self-reminder");
  const result = timeline(
    [...rows, e.systemThreadInterrupted()],
    false,
    "active",
  );
  expect(JSON.stringify(result.rows)).not.toContain("service-activity:");
});

it("uses only the root service timer while a nested agent runs", () => {
  const { e, rows } = fixture("self-reminder");
  const result = timeline(
    [...rows, e.turnStarted({ turnId: "subagent", parentToolCallId: "task" })],
    false,
    "active",
  );
  expect(
    result.rows.filter(
      (row) => row.kind === "turn" && row.status === "pending",
    ),
  ).toEqual([expect.objectContaining({ turnId: "turn-1" })]);
});

it.each([false, true])(
  "keeps in-flight service reasoning hidden after owner steer (accepted=%s)",
  (accepted) => {
    const { e, rows } = fixture("self-reminder");
    const started = e.reasoningStarted({ itemId: "service-thinking" });
    const delta = e.reasoningDelta({
      itemId: "service-thinking",
      delta: "SVC_THOUGHT\n",
    });
    const owner = e.clientTurnRequested({
      text: "Owner steer",
      initiator: "user",
      target: { kind: "steer", expectedTurnId: "turn-1" },
    });
    const events = [
      ...rows,
      started,
      delta,
      owner,
      ...(accepted
        ? [e.inputAccepted({ clientRequestId: owner.data.requestId })]
        : []),
      e.reasoningDelta({
        itemId: "service-thinking",
        delta: "still service reasoning\n",
      }),
    ];
    expect(timeline(events, false, "active").activeThinking).toBeNull();
    expect(timeline(events, true, "active").activeThinking?.text).toContain(
      "SVC_THOUGHT",
    );
  },
);

it("shows new owner reasoning after a steer while older service reasoning is still open", () => {
  const { e, rows } = fixture("self-reminder");
  const started = e.reasoningStarted({ itemId: "service-thinking" });
  const delta = e.reasoningDelta({
    itemId: "service-thinking",
    delta: "SVC_THOUGHT\n",
  });
  const owner = e.clientTurnRequested({
    text: "Owner steer",
    initiator: "user",
    target: { kind: "steer", expectedTurnId: "turn-1" },
  });
  const events = [
    ...rows,
    started,
    delta,
    owner,
    e.inputAccepted({ clientRequestId: owner.data.requestId }),
    e.reasoningStarted({ itemId: "owner-thinking" }),
    e.reasoningDelta({ itemId: "owner-thinking", delta: "OWNER_THOUGHT\n" }),
  ];
  expect(timeline(events, false, "active").activeThinking?.text).toContain(
    "OWNER_THOUGHT",
  );
});

it.each([false, true])(
  "keeps standalone persistent questions in service turns (active=%s)",
  (active) => {
    const { e, rows } = fixture("self-reminder");
    const marker = e.assistantCompleted({
      itemId: "question:qst_23456789ab",
      text: '::question{id="qst_23456789ab"}',
    });
    const result = timeline(
      [...rows, marker],
      false,
      active ? "active" : "idle",
    );
    expect(result.rows).toContainEqual(
      expect.objectContaining({
        kind: "conversation",
        role: "assistant",
        text: '::question{id="qst_23456789ab"}',
        sourceSeqStart: marker.seq,
      }),
    );
    expect(JSON.stringify(result.rows)).not.toContain("private reply");
    expect(JSON.stringify(result.rows)).not.toContain("ordinary wording");
  },
);

it("does not expose service prose containing a question marker", () => {
  const { e, rows } = fixture("self-reminder");
  const result = timeline([
    ...rows,
    e.assistantCompleted({
      text: 'Private details ::question{id="qst_23456789ab"}',
    }),
  ]);
  expect(result.rows).toEqual([]);
});
it.each(["pending", "rejected", "accepted"] as const)(
  "preserves per-group owner memberships on %s steer projections",
  (status) => {
    const e = createTimelineEventFactory({ threadId: "thread-1" });
    const ids = [crypto.randomUUID(), crypto.randomUUID()];
    const request = e.clientTurnRequested({
      text: "same",
      target: { kind: "auto", expectedTurnId: "turn-1" },
      inputGroups: [
        [{ type: "text", text: "same", mentions: [] }],
        [{ type: "text", text: "same", mentions: [] }],
      ],
    });
    request.data.clientSubmissions = ids.map((id, inputGroupIndex) => ({
      id,
      inputGroupIndex,
    }));
    request.data.sourceQueuedMessageIds = ["legacy-a", "legacy-b"];
    const events: ThreadEventRow[] = [e.turnStarted(), request];
    if (status === "accepted")
      events.push(e.inputAccepted({ clientRequestId: request.data.requestId }));
    if (status === "rejected")
      events.push(e.clientTurnRejected({ requestId: request.data.requestId }));
    const result = timeline(events, false, "active");
    const flatten = (
      rows: import("@bb/server-contract").TimelineRow[],
    ): import("@bb/server-contract").TimelineRow[] =>
      rows.flatMap((row) =>
        row.kind === "turn" && row.children
          ? [row, ...flatten(row.children)]
          : [row],
      );
    const users = flatten(result.rows).filter(
      (row) => row.kind === "conversation" && row.role === "user",
    );
    expect(users).toHaveLength(2);
    expect(
      users.map((row) =>
        row.kind === "conversation" && row.role === "user"
          ? row.clientSubmissionIds
          : [],
      ),
    ).toEqual(ids.map((id) => [id]));
    for (const row of users)
      expect(row).toMatchObject({
        submissionRequestId: request.data.requestId,
        sourceQueuedMessageIds: ["legacy-a", "legacy-b"],
      });
  },
);

describe("service final reply projection", () => {
  function replyTimeline(
    events: ThreadEventRow[],
    overrides: {
      completedTurnDisplay?: "collapse" | "flat";
      includeNestedRows?: boolean;
      withReplies?: boolean;
    } = {},
  ) {
    const decoded = fromRows(events);
    return buildThreadTimelineFromEvents({
      acceptedClientRequestContext: EMPTY_ACCEPTED_CLIENT_REQUEST_CONTEXT,
      contextWindowEvents: [],
      events: decoded,
      options: {
        ...options,
        threadStatus: "idle",
        completedTurnDisplay: overrides.completedTurnDisplay ?? "collapse",
        includeNestedRows: overrides.includeNestedRows ?? false,
      },
      ...(overrides.withReplies === false
        ? {}
        : {
            serviceFinalReplies: resolveServiceFinalRepliesFromEvents(decoded),
          }),
    }).rows;
  }
  function answeredTurn() {
    const { e, rows } = fixture("direction-result");
    return [
      ...rows,
      e.toolCallStarted({ itemId: "t1", arguments: {} }),
      e.toolCallCompleted({ itemId: "t1", arguments: {} }),
      e.assistantCompleted({ text: "Release is blocked on your card" }),
      e.turnCompleted(),
    ];
  }

  it.each([
    ["collapse", false],
    ["flat", false],
    ["collapse", true],
    ["flat", true],
  ] as const)(
    "keeps only the named reply row, marked (%s, nested rows %s)",
    (completedTurnDisplay, includeNestedRows) => {
      const rows = replyTimeline(answeredTurn(), {
        completedTurnDisplay,
        includeNestedRows,
      });
      expect(rows).toEqual([
        expect.objectContaining({
          kind: "conversation",
          role: "assistant",
          text: "Release is blocked on your card",
          serviceReply: true,
        }),
      ]);
    },
  );

  it("formats a marked reply under a Post header in CLI text", () => {
    const text = formatThreadTimelineText(replyTimeline(answeredTurn()), {
      color: false,
      verbose: false,
    });
    expect(text).toContain("Release is blocked on your card");
    expect(text).toMatch(/── Post\b/);
    expect(text).not.toContain("Assistant");
  });

  it("without an entry the turn is projected as before", () => {
    expect(replyTimeline(answeredTurn(), { withReplies: false })).toEqual([]);
  });

  it("hides subagent text and keeps the top-level reply", () => {
    const { e, rows } = fixture("direction-result");
    const result = replyTimeline(
      [
        ...rows,
        e.delegationStarted({ itemId: "d1", childRef: "thr_c", label: "c" }),
        e.assistantCompleted({ text: "child prose", parentToolCallId: "d1" }),
        e.delegationCompleted({ itemId: "d1", childRef: "thr_c", label: "c" }),
        e.assistantCompleted({ text: "Top-level reply" }),
        e.turnCompleted(),
      ],
      { includeNestedRows: true },
    );
    expect(result).toEqual([
      expect.objectContaining({ text: "Top-level reply", serviceReply: true }),
    ]);
  });

  function rejectedSteerTurn(finalText: string) {
    const { e, request } = fixture("direction-result");
    const steer = e.clientTurnRequested({
      text: "Owner steer",
      initiator: "user",
      target: { kind: "steer", expectedTurnId: "turn-1" },
    });
    return [
      request,
      e.turnStarted(),
      e.inputAccepted({ clientRequestId: request.data.requestId }),
      steer,
      e.clientTurnRejected({ requestId: steer.data.requestId }),
      e.toolCallStarted({ itemId: "t1", arguments: {} }),
      e.toolCallCompleted({ itemId: "t1", arguments: {} }),
      e.assistantCompleted({ text: "intermediate text" }),
      e.toolCallStarted({ itemId: "t2", arguments: {} }),
      e.toolCallCompleted({ itemId: "t2", arguments: {} }),
      e.assistantCompleted({ text: finalText }),
      e.turnCompleted(),
    ];
  }

  it("rejected steer, empty final: the turn stays hidden and the steer input stays visible", () => {
    const rows = replyTimeline(rejectedSteerTurn(""));
    expect(rows).toEqual([
      expect.objectContaining({
        kind: "conversation",
        role: "user",
        text: "Owner steer",
      }),
    ]);
  });

  it("rejected steer, non-empty final: only the reply and the steer input are visible", () => {
    const rows = replyTimeline(rejectedSteerTurn("Final reply"));
    expect(rows).toEqual([
      expect.objectContaining({ role: "user", text: "Owner steer" }),
      expect.objectContaining({
        role: "assistant",
        text: "Final reply",
        serviceReply: true,
      }),
    ]);
  });
});
