The D3 tasks of bb-core `cabce49e88` tasks.md, with the source numbering. Section 1 (D1) and the candidate gates of section 5 other than 5.1 are not part of this change. Deviations: `design.md` § Relocated references and deviations.

## 2. D3 · Rule and projections (test first)

- [x] 2.1 `packages/thread-view/src/service-final-reply.ts`: `SERVICE_FINAL_REPLY_REASONS`, the turn input type and `resolveServiceFinalReply(input)`; export from `index.ts`. Unit tests for every row of the `design.md` D3-b table: answer after a tool; commentary before the last tool → null; empty / whitespace → null; question marker → null; owner-post after text → null; identical successful post → null; failed post → reply; different text after a post → reply; delegation item after text → null; subagent text after the top-level message → the top-level message; open background task → null; interrupted / failed → null; other reasons → null; accepted owner steer → null; rejected steer → reply.
- [x] 2.2 `packages/db`: `loadServiceFinalReplyTurnInput(db, threadId, turnId)` from the full turn (index `events_thread_turn_type_item_sequence_idx`; accepted requests through a lookup, see design § Relocated references and deviations), including owner-post `text` arguments and success. DB test with seeded events for the D3-b shapes, one per provider normalisation (Claude, Codex, ACP).
- [x] 2.3 `classifyServiceTurns` / `filterRows` take `serviceFinalReplies: ReadonlyMap<turnId, { replySeq: number | null }>`, one entry per qualifying turn (silent ones too); a row of an entry's turn is hidden by turn membership, not by `hiddenAt`, except the `replySeq` row (marked `serviceReply`) and today's exceptions. `packages/thread-view/test/service-turns.test.ts`: named row kept, others hidden; no entry → as today; collapsed (`completedTurnDisplay`) and nested-row paths; `"rejected steer, empty final: the turn stays hidden and the steer input stays visible"` (service request → owner steer request rejected → tool → intermediate text → empty final; entry `replySeq: null`) and `"rejected steer, non-empty final: only the reply and the steer input are visible"`.
- [x] 2.4 Server: resolve the map (every qualifying turn the window touches, silent ones included) in `thread-timeline-windows.ts`, turn details, `buildThreadConversationRows` (`timeline.ts:1815`, used by `getThreadMessage` `:1992` and the outline `:2055`); bump `CONVERSATION_OUTLINE_PROJECTION_VERSION` to 3. Server test: one seeded coordinator thread with post, reply and completion; the timeline window, a page cut between post / reply / completion, turn details, `GET .../messages/:seq` and the outline give the same reply; a stored version-2 outline is rebuilt; the rejected-steer fixture of 2.3 gives the same result on every surface.
- [x] 2.5 Contract and clients: optional `serviceReply: z.literal(true)` on the assistant conversation row (`packages/server-contract/src/thread-timeline.ts`); `timelineRowSignatures.ts` includes it; app row shares `OwnerPostRow` chrome (`ThreadTimelineRows.tsx`), render test.
- [x] 2.6 CLI: `format-timeline-text.ts` header `Post` for a marked row; `visibleThreadOutput` (`show.ts:905`) builds the turn input from the full log and uses 2.1. Tests in `apps/cli/src/__tests__`: output equals the timeline reply for the 2.4 fixture; commentary-before-tool → previous visible output.

## 3. D3 · Attention once per turn (test first)

- [x] 3.1 Ingest-handler tests (through the daemon events route, not `applyTurnCompletedEvent` directly): qualifying turn → `latestAttentionAt` raised and one `experimental_thread.ownerPost` with the text; the same `turn/completed` twice in one batch → one raise, one event; again after a harness restart → none; emit throws after commit (simulated stop), then redelivery → attention raised, no event; empty, interrupted, failed, other reason, archived thread, identical post → none; 5000-character reply → event text 4000 characters, row full; historical turn read through the timeline → no raise.
- [x] 3.2 `applyServiceFinalReplyAttentionInTransaction(tx, eventInputs, insertedInputIndexes)` in `packages/db` (first stored completion per turn, rule 2.1, attention write); call it inside the transaction at `apps/server/src/internal/events.ts:1233`; after commit notify `read-state-changed` and emit through `emitPluginThreadOwnerPost`; emit errors logged, not thrown. Green.
- [x] 3.3 Push plugin test: one owner-post push for a qualifying turn and none from its `thread.idle`.
- [x] 3.4 D3-g (lead-approved): `experimental_serviceTurnCapabilities()` returns `finalReply: { version: 1 }` with the optional SDK type per the `design.md` D3-g contract; contract test: present on this server, and a reader that treats a missing field as hidden replies.

## 4. Docs

- [x] 4.1 `docs/system-overview.md` § Service turn presentation (final reply evidence, one resolution per turn, attention).
- [x] 4.2 `FORK.md`: one paragraph for D3.

## 5. Checks

- [x] 5.1 Focused package typecheck and tests; counts recorded (log `d3-suites-02aa625.log` in the direction's thread storage; `packages/db` `test/thread-drafts-migration.test.ts` fails 2 tests on base `7f71eedc0f` too).
