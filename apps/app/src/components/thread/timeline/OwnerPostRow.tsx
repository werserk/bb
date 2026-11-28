import type {
  TimelineOwnerPostRow,
  TimelineServiceReplyRow,
} from "@bb/thread-view";
import { ownerPostText } from "@bb/thread-view";
import { ThreadMentionCardsContext } from "@/components/thread/ThreadMentionCard.js";
import { ConversationMessageContent } from "./ConversationMessageContent.js";

interface OwnerPostRowProps {
  projectId: string | undefined;
  row: TimelineOwnerPostRow | TimelineServiceReplyRow;
}

export function OwnerPostRow({ projectId, row }: OwnerPostRowProps) {
  const pending = row.kind === "work" && row.status === "pending";
  const text =
    row.kind === "conversation" ? row.text : (ownerPostText(row) ?? "");
  return (
    <div data-owner-post={pending ? "pending" : "completed"}>
      <div className="flex items-center gap-2 px-2 pb-1 text-xs text-muted-foreground">
        <span
          aria-hidden
          className="size-1.5 shrink-0 rotate-45 bg-timeline-accent"
        />
        <span>Post</span>
        <span aria-hidden>·</span>
        <span>{pending ? "Posting" : "Posted"}</span>
      </div>
      <ThreadMentionCardsContext.Provider value={true}>
        <ConversationMessageContent
          attachments={null}
          id={row.id}
          mobileActionDisplay="overflow"
          projectId={projectId}
          role="assistant"
          showActions={false}
          streaming={false}
          text={text}
          threadId={row.threadId}
          timestamp={row.startedAt}
          turnId={row.turnId}
        />
      </ThreadMentionCardsContext.Provider>
    </div>
  );
}
