## Context

Copy of the D3 sections of bb-core `cabce49e88:openspec/changes/service-delivery-drafts-final-reply/design.md` (rev 3), applied on `core/stop-tails-12-d3` from base `7f71eedc0f` (the `0.50.1` line, not the `.57` line the source was written against). Line references below are the source's; § Relocated references and deviations names where the code actually lives on this base.

### Consumers checked (D3)

| Site | Today | Change |
|---|---|---|
| `packages/thread-view/src/service-turn-projection.ts:9` `classifyServiceTurns` → `filterRows` (`:79-117`) | hides hidden-range rows except question markers, owner input, approvals/questions, completed owner-post tool rows | keeps the one row named by the resolved reply (D3-f) and marks it |
| `packages/thread-view/src/build-thread-timeline.ts:1229,1352` (app timeline windows via `thread-timeline-windows.ts:170-184`, public route `apps/server/src/routes/threads/data.ts:250,323`, `bb thread show`) | `filterRows` | receives the resolved replies |
| `packages/thread-view/src/build-thread-timeline.ts:1386` turn details | a service turn returns no rows | the reply row only; tools and intermediate text stay hidden |
| `apps/server/src/services/threads/timeline.ts:1815` `buildThreadConversationRows` → `getThreadMessage` (`:1992`, `bb thread show --message`) and `loadThreadConversationOutline` (`:2055`) | built from `listStoredConversationOutlineEventRows`, whose tool rows drop `$.item.arguments`/`result` (`packages/db/src/data/events.ts:3170`) | receives the resolved replies; never infers a post's text from these rows |
| materialized outline (`threadConversationOutlines`, key `buildThreadConversationOutlineProjectionKey`, `CONVERSATION_OUTLINE_PROJECTION_VERSION = 2`, `timeline.ts:1738`) | survives a core swap | version bumped to 3 |
| in-memory timeline cache (`timeline-cache.ts`, revision from `buildThreadTimelineCacheRevision`) | process-local | emptied by the core restart; a reply appears with the completion event, which changes the revision |
| `apps/cli/src/commands/thread/show.ts:905` `visibleThreadOutput` (`bb thread output` without `--include-service`, `:636`) | own scan of all log rows; service output never visible | applies the same pure rule to the full log (it already has every row) |
| `packages/thread-view/src/format-timeline-text.ts:398` | header `User` / `Assistant` | header `Post` for a marked row |
| `apps/app/src/components/thread/timeline/ThreadTimelineRows.tsx:1749-1758`, `OwnerPostRow.tsx` | Post chrome for owner-post tool rows | a marked assistant row uses the same chrome |
| `packages/client-core/src/timeline/timelineRowSignatures.ts:96` | signature includes `presentation.ownerPost` | includes `serviceReply` |
| `apps/server/src/internal/events.ts:1233-1278` daemon event ingest | append in one `immediate` transaction, then effects for inserted indexes | the reply's attention is written inside that transaction (D3-e) |
| `apps/server/src/services/threads/owner-post.ts`, `tool-calls.ts:222` | attention + `experimental_thread.ownerPost` for an owner-post tool | unchanged; `emitPluginThreadOwnerPost` reused |
| `plugins/push-notifications/sender.ts:319,407,660-686` | pushes on `ownerPost`, read-state aware; `thread.idle` of a service turn is `experimental_attention: "skipped"` | no change |
| `packages/plugin-sdk/src/backend-contract.ts:2175` `experimental_serviceTurnCapabilities()` | `{ serviceTurns: { version: 1 } }` | gains `finalReply: { version: 1 }` (D3-g, lead-approved) |
| WProjects `bb-adapter-server.ts:618` | `ownerPost` → `settled.threadChanged` | no change |

## Decisions

### D3-a · Reason-based in core

Core shows the final reply when every accepted request of the turn is a hidden service request with `reason === SERVICE_TURN_REASONS.directionResult` (`packages/domain/src/service-turn.ts:6`), the stored `client/turn/requested.serviceTurn.reason`. The reason set is one exported constant `SERVICE_FINAL_REPLY_REASONS` in `@bb/thread-view` (the server and the CLI both depend on it). "Accepted" follows the server's binding of requests to the turn (`turn/input/accepted` → `listStoredTurnRequestEventsForTurn`, `packages/db/src/data/events.ts:2329`): an owner steer accepted into the turn disqualifies it (its replies are already visible after the steer, `service-turn-projection.ts:32`); a rejected steer is not a request of the turn and does not.

### D3-b · Evidence of a final answer, silence when ambiguous

Review H3: the last top-level `agentMessage` is not always an answer. "I'll check the build" followed by a tool call and a clean completion is commentary, and Codex drops the commentary/final distinction when it translates items (`plugins/provider-codex/src/delta-translation.ts:809`: `agentMessage` keeps only `text`; the raw `MessagePhase` is not stored). No provider stores a reliable "final" flag, so the evidence is the turn's structure, which every provider (Claude, Codex, ACP, Pi) normalises the same way: top-level items with `item/started` and a terminal event.

Let *M* be the last top-level (`parentToolCallId IS NULL`) `item/completed` of kind `agentMessage` in the turn. The turn has a final reply only when all of these hold:

1. the turn's `turn/completed` has `status: "completed"`;
2. *M* exists and its text, trimmed, is non-empty and is not a conversation question marker;
3. no top-level item other than an assistant message (`agentMessage`), reasoning (`reasoning`) or user message (`userMessage`) has an `item/started` or terminal event with a sequence after *M* (no tool, command, file change, delegation, plan update, background task or extension item after the answer); a trailing user message does not disqualify *M*, because an accepted owner input already disqualifies the turn (D3-a) and the rest carry no work;
4. every top-level item started in the turn has a terminal event (nothing still open at completion, e.g. a background task);
5. *M* is not text-identical (after trim) to a successful owner post in the same turn (D3-c).

Otherwise the turn shows nothing, and no earlier message is promoted: a message before the last tool is commentary, never the reply. Several messages after the last tool: only *M*, the last, is the reply.

| Turn shape | Result |
|---|---|
| text → tool → text "Done, X is ready" | the last text |
| "I'll check the build" → tool → completed | silence |
| tool → completed (no text) | silence |
| text → owner-post tool → completed | the post only (rule 3: the post is a tool after the text) |
| owner-post tool → identical text | the post only (rule 5) |
| owner-post tool → different text | post and reply |
| text → subagent (delegation item) → completed | silence (the delegation item is after *M*) |
| subagent text after the last top-level text | ignored (not top-level); the top-level *M* decides |
| background task still running at completion | silence |
| interrupted or failed | silence |

Known limit: a Codex turn whose last item is a commentary message with no tool after it is indistinguishable from an answer and is shown. Storing the Codex phase would remove that case but changes the provider translation and stored item shape; not proposed here, reported as a follow-up.

### D3-c · Duplicate with an owner post: suppress only an exact match

Lead decision Q2: the reply is suppressed only when its trimmed text equals the trimmed `text` argument of an owner-post tool call that completed successfully in the same turn. A failed or rejected post does not suppress it. Evidence: in the incident thread, 0 of 42 turns with `wprojects_post` ended with identical text, and some finals carried an ask the post did not, so a broader rule would drop asks.

### D3-d · Presentation: one optional row field, Post chrome

`timelineAssistantConversationRowSchema` (`packages/server-contract/src/thread-timeline.ts`) gains optional `serviceReply: true`. The kept row keeps its real kind (an assistant message); the app renders it with the owner-post chrome (`OwnerPostRow`'s header and content renderer, factored so both row kinds share it); the CLI text header is `Post`. Rejected: synthesising a fake owner-post tool row. The visible row shows the full stored message. The emitted `experimental_thread.ownerPost.text` is cut to 4000 characters (WProjects `POST_MAX_CHARS`, `plugins/projects/src/server/protocol.ts:76`) on a character boundary with `…`.

### D3-e · Attention exactly once per turn, written atomically

Review H2: a repeated `turn/completed` (a lost HTTP response, a daemon resend) is appended again with a new sequence (`packages/db/src/data/events.ts:683-690` appends any event of a started turn; nothing dedupes terminal turn events), so "effect only when inserted" (`apps/server/src/internal/events.ts:957-962`) does not mean "once per turn"; and an effect after commit can be lost by a crash.

Decision: the effect identity is (`threadId`, `turnId`), decided and written in the same transaction as the append.

1. In the ingest transaction (`events.ts:1233`, `deps.db.transaction(..., { behavior: "immediate" })`), after `appendDaemonEventsInTransaction`, a new `applyServiceFinalReplyAttentionInTransaction(tx, eventInputs, insertedInputIndexes)` (in `packages/db`) visits each inserted root `turn/completed`.
2. It skips the turn unless this is the turn's **first** stored `turn/completed`: no `turn/completed` row for the same (`threadId`, `turnId`) with a smaller sequence (index `events_thread_turn_type_item_sequence_idx`). A repeat in the same batch, after a restart or after a crash finds the earlier row and does nothing.
3. It resolves the reply from the turn's stored events (D3-b, the shared pure rule) and, if there is one and the thread is neither archived nor deleted, sets `latestAttentionAt` in the same transaction.
4. After commit, the handler sends the `read-state-changed` notification and emits `experimental_thread.ownerPost` for each turn it raised.

Guarantees: the attention write is exactly once per turn (it commits or rolls back with the first completion row). The plugin event is **at most once**: a crash between commit and step 4 loses that push while the thread's attention marker stays raised; a later repeat cannot emit, because step 2 skips it. The event payload (`{ thread, text }`) has no stable key, and adding one is an SDK change; the push plugin's read-state check (`sender.ts:319`) already drops a push for a thread the owner read. This is the guarantee the owner-post tool path has today.

**Agreed guarantee (lead, 2026-11-23):** the thread's attention mark is written atomically with the turn's first stored `turn/completed` and is exactly once per turn; `experimental_thread.ownerPost` for a final reply is emitted **at most once** per turn and may be lost on a crash between commit and emit. Receivers SHALL NOT expect a redelivery. No stable key is added to the payload.

A projection of an old turn, a timeline read or a replay never raises (lead decision Q3): only step 1 writes attention.

### D3-f · One resolution per turn for every projection

Review M2: a projection must not decide from a window. A window can cut between the post, the reply and the completion, and the outline/`show --message` rows drop tool arguments (`events.ts:3170`), so window-local inference gives different answers on different surfaces.

Decision:

- The pure rule `resolveServiceFinalReply(turnInput)` lives in `packages/thread-view/src/service-final-reply.ts`. Its input is the whole turn: accepted requests with their service descriptors, the completion status, the top-level items with their first/terminal sequences, *M*'s sequence and text, and the owner-post calls with their `text` argument and success.
- The server builds that input per turn with `loadServiceFinalReplyTurnInput(db, threadId, turnId)` (`packages/db`), from the full stored events of the turn (indexed by thread, turn, type, item kind) and `listStoredTurnRequestEventsForTurn`. Every server projection (timeline windows, turn details, `getThreadMessage`, outline) resolves each qualifying turn it touches (D3-a) and passes a map `turnId → { replySeq: number | null }` into `classifyServiceTurns`. The entry exists for **every** qualifying turn, also a silent one (`replySeq: null`). The same turn therefore gives the same result in every window and every surface.
- A row whose `turnId` has an entry is projected as hidden **by turn membership**, not by the request-sequence switch `hiddenAt` (`service-turn-projection.ts:32-49`, `:116-119`): it is dropped unless it is the `replySeq` row (kept, marked) or one of today's exceptions (the owner's own input, question markers, questions and approvals, completed owner-post tool rows). This closes review round 2 M2: after a rejected owner steer, `hiddenAt` switches to visible at the steer's request sequence, so today the turn's later tools, intermediate text and empty final leak into the owner view; with the entry they stay hidden, the reply (if any) is the only assistant row shown, and the owner's steer input stays visible through the owner-input exception. Rows without an entry are projected exactly as today.
- The CLI's `visibleThreadOutput` already reads every log row, builds the same input and calls the same rule.
- `CONVERSATION_OUTLINE_PROJECTION_VERSION` goes from 2 to 3 so a materialized outline built by `.57` is rebuilt.
- Historical turns (lead decision Q3): the projection is derived, so older completed `direction-result` turns with an unambiguous final show it, without attention. Measured by the reviewer on `coord.json` under the round-0 rule: about 252 OrangeHack turns, 28 of them with a successful post. The D3-b evidence rule is stricter, so the number is at most that; it is recounted in phase 2 with the shipped rule (task 2.2) for the owner card. Older ambiguous ones stay silent.

### D3-g · Capability for the plugin's rollout and rollback

Review M3: if the coordinator skill stops posting explicitly while core cannot show final replies (new plugin on `.57`, or a core rollback), the owner sees nothing.

Approved by the lead (2026-11-23): a real mechanism instead of an agreement about release order. Capability contract:

| Item | Contract |
|---|---|
| Name | `serviceTurns.finalReply`, inside the result of `experimental_serviceTurnCapabilities()` (`packages/plugin-sdk/src/backend-contract.ts:2175`) |
| Shape | `{ serviceTurns: { version: 1, finalReply?: { version: 1 } } }`; additive and experimental; `serviceTurns.version` stays 1 |
| Meaning of `finalReply.version === 1` | this server shows the final reply of a completed hidden `direction-result` service turn to the owner as a post under the D3-b evidence rule, on every owner surface (D3-f), and raises attention once per turn with an at-most-once `experimental_thread.ownerPost` (D3-e) |
| Absent | on `.57` and every older core, and on any core that drops this change: the field is missing (not `false`), and a plugin SHALL treat absence as "final replies are hidden" |
| Reader rule (plugin D3 part) | read at each prompt it renders, never cached across a server restart; rely on the final text only when `finalReply?.version === 1`, otherwise keep the explicit `wprojects_post` |
| Future change | a different meaning gets a new `finalReply.version`; readers accept only versions they know |

With this, a core-only rollback restores explicit posts by itself at the plugin's next prompt.

The plugin relies on the capability check only; there is no release-order precondition and no alternative path. Test: after a core-only rollback (candidate → `.57`) with the new plugin installed, the first freshly built coordinator prompt instructs an explicit `wprojects_post` (gate 7, task 5.6). A prompt already built before the rollback, and a stale CLI, do not change behaviour by a server swap (review round 2, accepted).

## Relocated references and deviations

| Source reference | On this base |
|---|---|
| rule in `packages/thread-view/src/service-final-reply.ts` | the rule lives in `packages/domain/src/service-final-reply.ts`; `packages/thread-view/src/service-final-reply.ts` re-exports it. `packages/db` needs the same rule for the in-transaction attention and must not depend on `@bb/thread-view`. |
| `thread-timeline-windows.ts` window resolution | the window, nested-window, conversation-row, outline and turn-details projections all resolve in `apps/server/src/services/threads/timeline.ts` through `service-final-replies.ts` (`loadServiceFinalReplies`) |
| `apps/server/src/internal/events.ts:1233` ingest transaction | the `immediate` transaction around `appendDaemonEventsInTransaction` (about line 896); the after-commit announce is `announceServiceFinalReplies` in `apps/server/src/services/threads/owner-post.ts` |
| `backend-contract.ts:2175` capability | `packages/plugin-sdk/src/backend-contract.ts` `experimental_serviceTurnCapabilities()`; the server value is one constant, `apps/server/src/services/threads/service-turn-capabilities.ts`, also returned by `GET /capabilities/service-turns` (the API audit says that route mirrors the method) |
| the materialized outline lists a rejected steer | on this base the outline orders a rejected steer input after the turn's rows (also with `includeService`, before this change); the server test compares the outline's visible rows as a set |
| `bb thread output` (`visibleThreadOutput`) | a request accepted into a qualifying turn does not reset the visible output; when a stored row cannot be parsed the CLI resolves no replies and keeps the previous behaviour |
| `listStoredTurnRequestEventsForTurn` for the accepted requests (D3-a, D3-f) | that helper scans every request of the thread, so resolving K turns cost K × the request count (review M1). The loader seeks the turn's `turn/input/accepted` rows by (thread, turn, type) and takes the service descriptors from a lookup: the server's projections pass the hidden requests already read from `listStoredServiceTurnContextRows` and read no request rows; ingest uses `readServiceFinalReplyRequests`, which walks the thread's requests backwards from the acceptance and stops at the last one found. A request the lookup does not know counts as ordinary and disqualifies the turn, as before. Query-cost case: every 50th turn of the history world qualifies. |
| D3-e attention in the ingest transaction | the step runs in a savepoint inside that transaction; when it throws, the savepoint rolls back, the failure is logged and the batch still commits, so the reply stays without attention (review m3) |
| "after a harness restart" (task 3.1) | the test harness has an in-memory database and no restart helper; the rule keeps no process state, so the test redelivers the completion in a later batch with a new plugin event emitter |

## Compatibility

Visible text for one coordinator reply to a report (`wprojects_post` = explicit post):

| Core | Plugin | Owner sees | Verdict |
|---|---|---|---|
| `.57` | released | explicit post; final text hidden | today |
| candidate | released | explicit post, plus the final text when it differs (identical suppressed) | acceptable transition; possible near-duplicate |
| candidate | new (D3 part) | the final text as a post | target |
| `.57` | new | explicit post (capability absent, the plugin keeps posting) | safe by D3-g |

Clients: the CLI ships in the same candidate prefix (inferred from `ops/bb-fork/build-candidate`; checked in gate 6). An older app ignores `serviceReply` and shows a plain assistant message. An older CLI against the new server shows the row in `bb thread show` (server-projected) but its own `visibleThreadOutput` (`show.ts:923`) still hides it in `bb thread output`; that pair only exists with a stale binary.


No migration, no `HOST_DAEMON_PROTOCOL_VERSION` change, no dependency change. One optional public timeline field; one optional experimental capability field (D3-g). Release stays owner-approved.

## Risks / Trade-offs

- [A Codex commentary message with no tool after it is shown as a reply] → D3-b known limit; follow-up to store the phase.
- [A push lost on a crash between commit and emit] → attention stays raised; at most once (D3-e).
- [Late item events after `turn/completed` can change the projected reply after attention was decided] → providers emit items before completion; the projection is the truth, the raise is a notification.
- [Up to about 252 historical replies appear on upgrade] → lead decision Q3; no attention for them.
