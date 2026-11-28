## Why

This change is the D3 part of bb-core OpenSpec change `service-delivery-drafts-final-reply` rev 3 (bb-core `cabce49e88`), copied for the `0.50.1+werserk.12` candidate. D1 (queue readiness) is a separate slice and is not part of this change.

Separately, when a coordinator reacts to a direction's report in a hidden `direction-result` service turn, its final reply stays hidden: 115 of the 235 such turns without a post or question in the incident sample ended with text addressed to the owner (same report, §3); the plan reviewer counted about 252 completed turns with a final across the whole thread under the round-0 rule; the stricter evidence rule of `design.md` D3-b shows at most that many (recount in phase 2). The owner can only see it with `--include-service`.

Owner decision 3 (card `qst_izmsqumdib`, 2026-11-23, relayed by lead `thr_scp6tb3atg`; option `visible_reply`): the final text of a hidden `direction-result` turn becomes an owner post; an empty final reply means silence. It revises "background turns are invisible" (2026-11-03, `thr_8ydaq793dp`) for this case only.

## What Changes

- **D3 · The real final answer of a direction-result service turn is visible.** For a completed root turn whose every accepted request is a hidden service request with reason `direction-result`, the owner projection keeps the turn's last top-level assistant message when the turn's structure shows it is the answer (nothing but text or reasoning after it, nothing still open) and marks it so the app and CLI present it like an owner post. The decision is made once per turn from the whole stored turn, so the timeline, turn details, `show --message`, the outline and `bb thread output` agree. When the turn's first completion is stored, core raises thread attention in the same transaction and then emits `experimental_thread.ownerPost` (at most once). Ambiguous shapes, empty text, a question marker, or text identical to a successful owner post in the same turn add nothing. A new experimental capability `serviceTurns.finalReply` tells the plugin the server does this; it is absent on older cores, where the plugin keeps explicit posts.
- Docs: `docs/system-overview.md` § Service turn presentation, `FORK.md`.

### Behaviour now and after

D3: what the owner projection shows of a hidden service turn.

| Hidden service turn | `.57` today | After |
|---|---|---|
| `direction-result`, completed, text after the last tool | hidden | final reply shown as a post; attention once, `experimental_thread.ownerPost` at most once |
| `direction-result`, completed, text only before the last tool, or none | hidden | hidden, nothing raised |
| a top-level item still open at completion | hidden | hidden |
| completion delivered twice or after restart | n/a | one raise in total |
| older turns stored before the upgrade | hidden | unambiguous replies shown, no attention |
| final text is a question marker | marker visible | unchanged, nothing extra |
| final text identical to a successful owner post in the turn | post visible | post only |
| owner steer accepted into the turn | replies after the steer visible | unchanged (turn does not qualify); a rejected steer does not disqualify |
| interrupted or failed | hidden | hidden |
| `helper-result`, `coordinator-background`, `self-reminder`, other reasons | hidden | hidden |
| input, tool work, reasoning, intermediate text | hidden (owner posts, questions, approvals excepted) | unchanged |

## Capabilities

### New Capabilities
- `service-turn-final-reply`: owner visibility and attention for the final reply of a completed `direction-result` service turn.

### Modified Capabilities
None in this repository. The plugin repository's `openspec/specs/platform-routing/spec.md` § "Agent-only outcome transport" conflicts with this change and is revised by the lead's D3 plugin part, not here.

## Impact

- Code: `packages/domain/src/service-final-reply.ts` (new; the rule), `packages/thread-view/src/{service-final-reply.ts (new, re-exports the rule),service-turn-projection.ts,build-thread-timeline.ts,format-timeline-text.ts,owner-post.ts}`, `packages/db/src/data/service-final-reply.ts` (new; turn input loader, in-transaction attention), `apps/server/src/internal/events.ts` (ingest transaction), `apps/server/src/services/threads/{service-final-replies.ts (new),timeline.ts,owner-post.ts,service-turn-capabilities.ts (new)}` (per-turn resolution, outline version 3, announce after commit, capability), `packages/server-contract/src/thread-timeline.ts` (one optional field), `packages/client-core/src/timeline/timelineRowSignatures.ts`, `apps/app` timeline row rendering, `apps/cli/src/commands/thread/show.ts`, `packages/plugin-sdk` (experimental capability field); tests beside each.
- No database migration, no new event type, no daemon protocol change, no stored-data rewrite. The materialized outline is rebuilt once (projection version 3). The timeline row gains one optional field; old clients ignore it. The capability field is an additive experimental SDK change (lead-approved).
