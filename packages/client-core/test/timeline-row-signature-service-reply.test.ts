import type { ThreadTimelineViewRow } from "@bb/thread-view";
import { describe, expect, it } from "vitest";
import { timelineRowRenderSignature } from "../src/timeline/timelineRowSignatures.js";

function assistantRow(serviceReply?: true): ThreadTimelineViewRow {
  return {
    kind: "conversation",
    id: "reply",
    threadId: "thr_main",
    turnId: "turn-1",
    sourceSeqStart: 5,
    sourceSeqEnd: 5,
    startedAt: 1,
    createdAt: 1,
    role: "assistant",
    messageSeq: 5,
    text: "Release is ready",
    attachments: null,
    ...(serviceReply === undefined ? {} : { serviceReply }),
  } as ThreadTimelineViewRow;
}

describe("timelineRowRenderSignature", () => {
  it("changes when an assistant row becomes a service reply", () => {
    expect(timelineRowRenderSignature(assistantRow(true))).not.toBe(
      timelineRowRenderSignature(assistantRow()),
    );
  });
});
