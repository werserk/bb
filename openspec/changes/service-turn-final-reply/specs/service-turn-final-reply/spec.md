## ADDED Requirements

### Requirement: Qualifying service turns

A turn SHALL qualify for a visible final reply only when it is a root turn that completed with status `completed` and every request accepted into the turn is a hidden service request with reason `direction-result`. Interrupted or failed turns, other reasons and turns with an accepted owner request SHALL be projected as before.

#### Scenario: Other service reasons stay hidden

- **WHEN** a hidden turn with reason `helper-result`, `coordinator-background` or `self-reminder` completes with final text
- **THEN** the owner projection shows nothing from that turn except the existing exceptions

#### Scenario: Interrupted or failed turn

- **WHEN** a hidden `direction-result` turn is interrupted or fails after writing assistant text
- **THEN** that text stays hidden

#### Scenario: Accepted and rejected owner steer

- **WHEN** the owner's steer is accepted into a `direction-result` turn
- **THEN** the turn does not qualify and is projected as before
- **AND** when the steer is rejected instead, the turn still qualifies

### Requirement: Evidence of a final answer

The final reply SHALL be the turn's last top-level assistant message, and only when its trimmed text is non-empty and is not a conversation question marker, no top-level item other than an assistant message, reasoning or a user message starts or ends after it, and every top-level item of the turn has ended. When any condition fails the turn SHALL show nothing, and an earlier message SHALL NOT take its place.

#### Scenario: Real answer after a tool

- **WHEN** the turn writes text, runs a tool, then ends with "Done, the release is ready"
- **THEN** "Done, the release is ready" is the reply

#### Scenario: Commentary before the last tool is not a reply

- **WHEN** the turn writes "I'll check the build", runs a tool and completes with no text after it
- **THEN** nothing from the turn is shown

#### Scenario: Silent reaction

- **WHEN** a qualifying turn completes with no top-level assistant text, or only whitespace
- **THEN** nothing from the turn is shown

#### Scenario: Work still open at completion

- **WHEN** a top-level item, such as a background task, has not ended when the turn completes
- **THEN** nothing from the turn is shown

#### Scenario: Subagent text is not the reply

- **WHEN** a subagent writes text after the turn's last top-level message and nothing top-level follows that message
- **THEN** the top-level message is the reply

### Requirement: A reply identical to a successful post is suppressed

The reply SHALL be suppressed only when its trimmed text equals the trimmed text of an owner post that completed successfully in the same turn.

#### Scenario: Identical to a successful post

- **WHEN** the turn posts "Ready" successfully and then ends with "Ready"
- **THEN** only the post is shown

#### Scenario: Different text or a failed post

- **WHEN** the turn's post failed, or the reply differs from the post
- **THEN** the reply is shown

### Requirement: The same reply on every owner surface

The owner projection SHALL decide a turn's reply from the whole stored turn, never from a loaded window, and SHALL give the same result in the app timeline, turn details, `bb thread show`, `bb thread show --message`, the conversation outline and `bb thread output` without `--include-service`. A materialized outline built before this change SHALL be rebuilt.

#### Scenario: A page cut inside the turn

- **WHEN** a timeline page holds the reply but not the turn's post or completion
- **THEN** the page shows the same result as a page holding the whole turn

#### Scenario: Older turns after the upgrade

- **WHEN** the server starts on this change with completed `direction-result` turns stored before it
- **THEN** their unambiguous replies are shown and no attention is raised for them

### Requirement: The reply is presented as a post

The kept message SHALL be marked as a service reply and presented like an owner post. The turn's input, tool work, reasoning, subagent text and earlier assistant text SHALL stay hidden.

#### Scenario: Rejected steer with an empty final

- **WHEN** after a qualifying turn's request the owner's steer is rejected, and the turn then runs a tool, writes intermediate text and completes without a reply
- **THEN** none of the turn's rows is shown and the owner's steer input stays visible

#### Scenario: Rejected steer with a reply

- **WHEN** the same turn ends with a reply instead
- **THEN** only the reply and the owner's steer input are shown

#### Scenario: Coordinator answers a report

- **WHEN** a qualifying turn completes and its final reply is "Release is blocked on your card"
- **THEN** every owner surface shows that message once, presented as a post
- **AND** the turn's input and tool rows are not shown

### Requirement: Attention once per turn

When the first stored completion of a qualifying turn with a reply is committed, core SHALL raise the thread's attention in the same transaction, unless the thread is archived or deleted, and after commit SHALL emit `experimental_thread.ownerPost` with the reply cut to 4000 characters. A repeated completion of the same turn SHALL NOT raise or emit again. The event MAY be lost when the server stops between commit and emit; the attention SHALL NOT.

#### Scenario: Reply raises attention and one push

- **WHEN** a qualifying turn completes with a reply
- **THEN** the thread's attention is raised and exactly one `experimental_thread.ownerPost` event carries the reply text

#### Scenario: Completion repeated in one batch or after restart

- **WHEN** the daemon delivers the same turn's `turn/completed` twice in one batch, or again after a server restart
- **THEN** attention is raised and the event emitted once in total

#### Scenario: Server stops after commit

- **WHEN** the server stops after the completion committed and before the event was emitted, and the completion is delivered again after restart
- **THEN** the thread's attention stays raised and no event is emitted for that turn

#### Scenario: Long reply

- **WHEN** the reply is longer than 4000 characters
- **THEN** the emitted event text is cut to 4000 characters and the timeline row shows the full message

#### Scenario: No reply raises nothing

- **WHEN** a qualifying turn completes without a reply
- **THEN** no attention is raised and no event is emitted

### Requirement: Plugins can detect final replies

`experimental_serviceTurnCapabilities()` SHALL report `finalReply: { version: 1 }` inside `serviceTurns` on a server with this change.

#### Scenario: Capability present

- **WHEN** a plugin reads the service turn capabilities on a server with this change
- **THEN** `serviceTurns.finalReply.version` is 1
