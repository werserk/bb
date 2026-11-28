import { describe, expect, it, vi } from "vitest";
import { encodeClientTurnRequestIdNumber } from "@bb/domain";
import {
  collectLogLines,
  setupCommandOutputTestEnvironment,
  runCommand,
  stubServerApi,
} from "../helpers/command-output-harness.js";
import type { CommandRegistrar } from "../helpers/command-output-harness.js";
import * as fixtures from "../helpers/command-output-fixtures.js";
import { registerThreadCommands } from "../../commands/thread/index.js";

const OWNER_POST = {
  ownerPost: true,
  label: { pending: "Posting", completed: "Posted" },
  icon: { glyph: "MessageSquare" },
};

/** Builds a valid stored log; each call takes the next sequence. */
function log() {
  const rows: unknown[] = [];
  const add = (type: string, data: object, turnId?: string) => {
    const seq = rows.length + 1;
    rows.push({
      id: `e${seq}`,
      threadId: "thread-output",
      seq,
      createdAt: seq,
      scope: turnId ? { kind: "turn", turnId } : { kind: "thread" },
      type,
      data: turnId ? { providerThreadId: "p-1", ...data } : data,
    });
    return seq;
  };
  const request = (id: number, text: string, extra: object = {}) =>
    add("client/turn/requested", {
      direction: "outbound",
      requestId: encodeClientTurnRequestIdNumber({ value: id }),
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
    });
  const turn = (turnId: string, requestId: number) => {
    add("turn/started", {}, turnId);
    add(
      "turn/input/accepted",
      {
        clientRequestId: encodeClientTurnRequestIdNumber({ value: requestId }),
      },
      turnId,
    );
  };
  const text = (turnId: string, id: string, value: string) =>
    add(
      "item/completed",
      { item: { type: "agentMessage", id, text: value } },
      turnId,
    );
  const tool = (turnId: string, id: string, extra: object = {}) => {
    const item = { type: "toolCall", id, tool: "exec_command", arguments: {} };
    add(
      "item/started",
      { item: { ...item, ...extra, status: "pending" } },
      turnId,
    );
    add(
      "item/completed",
      { item: { ...item, ...extra, status: "completed" } },
      turnId,
    );
  };
  const serviceRequest = (id: number) =>
    request(id, "Report from a direction", {
      initiator: "agent",
      serviceTurn: {
        version: 1,
        visibility: "hidden",
        reason: "direction-result",
        origin: { pluginId: "wprojects", senderThreadId: "thr_direction" },
      },
    });
  const completed = (turnId: string) =>
    add("turn/completed", { status: "completed" }, turnId);
  return { rows, request, serviceRequest, turn, text, tool, completed };
}

describe("bb thread output for a service final reply", () => {
  setupCommandOutputTestEnvironment();

  const register: CommandRegistrar = (program) =>
    registerThreadCommands(program, () => "http://server");

  async function output(rows: unknown[]) {
    stubServerApi({
      "v1.threads.:id.$get": async () =>
        fixtures.makeThread({
          id: "thread-output",
          projectId: "p",
          providerId: "codex",
        }),
      "v1.threads.:id.output.$get": async () => ({ output: "SERVER" }),
      "v1.threads.:id.events.$get": async () => rows,
    });
    await runCommand(["thread", "output", "thread-output"], register);
    return collectLogLines(vi.mocked(console.log));
  }

  it("prints the reply the timeline shows for a post, reply and completion", async () => {
    const l = log();
    l.request(101, "Owner question");
    l.turn("turn-0", 101);
    l.text("turn-0", "a-0", "Owner answer");
    l.completed("turn-0");
    l.serviceRequest(102);
    l.turn("turn-1", 102);
    l.text("turn-1", "a-1", "Checking the direction");
    l.tool("turn-1", "post-1", {
      tool: "mcp__bb__wprojects_post",
      arguments: { text: "Release posted" },
      presentation: OWNER_POST,
    });
    l.text("turn-1", "a-2", "Also: the release is ready");
    l.completed("turn-1");
    expect(await output(l.rows)).toEqual(["Also: the release is ready"]);
  });

  it("keeps the previous visible output when the reply is commentary before a tool", async () => {
    const l = log();
    l.request(101, "Owner question");
    l.turn("turn-0", 101);
    l.text("turn-0", "a-0", "Owner answer");
    l.completed("turn-0");
    l.serviceRequest(102);
    l.turn("turn-1", 102);
    l.text("turn-1", "a-1", "I'll check the build");
    l.tool("turn-1", "tool-1");
    l.completed("turn-1");
    expect(await output(l.rows)).toEqual(["Owner answer"]);
  });
});
