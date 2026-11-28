import {
  getThread,
  raiseThreadAttention,
  type RaisedServiceFinalReply,
} from "@bb/db";
import { serviceFinalReplyEventText, type ToolCallResponse } from "@bb/domain";
import type { PluginRowPresentation } from "@get-bb/plugin-sdk";
import type { AppDeps } from "../../types.js";
import { runtimeErrorLogFields } from "../lib/error-log-fields.js";
import { emitPluginThreadOwnerPost } from "../plugins/plugin-thread-events.js";

interface RaiseOwnerPostAttentionArgs {
  input: unknown;
  presentation: PluginRowPresentation | null;
  response: ToolCallResponse;
  threadId: string;
}

function ownerPostInputText(input: unknown): string | null {
  if (typeof input !== "object" || input === null) return null;
  const text = (input as { text?: unknown }).text;
  return typeof text === "string" && text.trim().length > 0 ? text : null;
}

export function raiseOwnerPostAttention(
  deps: Pick<AppDeps, "db" | "hub">,
  args: RaiseOwnerPostAttentionArgs,
): void {
  if (args.presentation?.experimental_ownerPost !== true) return;
  if (!args.response.success) return;
  const text = ownerPostInputText(args.input);
  if (text === null) return;
  const thread = getThread(deps.db, args.threadId);
  if (!thread || thread.deletedAt !== null || thread.archivedAt !== null) {
    return;
  }
  const raised = raiseThreadAttention(deps.db, deps.hub, args.threadId);
  if (raised) emitPluginThreadOwnerPost(raised, text);
}

/**
 * Announces the final replies the ingest transaction raised attention for,
 * after commit: the read-state change, then one `ownerPost` plugin event with
 * the reply cut to the event limit. The event is at most once: a failed emit
 * is logged and never retried, because the attention is already committed and
 * a redelivered completion raises nothing.
 */
export function announceServiceFinalReplies(
  deps: Pick<AppDeps, "config" | "hub" | "logger">,
  raised: readonly RaisedServiceFinalReply[],
): void {
  for (const { thread, turnId, reply } of raised) {
    deps.hub.notifyThread(thread.id, ["read-state-changed"], {
      projectId: thread.projectId,
    });
    try {
      emitPluginThreadOwnerPost(thread, serviceFinalReplyEventText(reply.text));
    } catch (error) {
      deps.logger.warn(
        {
          threadId: thread.id,
          turnId,
          ...runtimeErrorLogFields(deps.config, error),
        },
        "Failed to emit the ownerPost event of a service final reply",
      );
    }
  }
}
