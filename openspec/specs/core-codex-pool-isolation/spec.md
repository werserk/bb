# core-codex-pool-isolation Specification

## Purpose
Keep pooled Codex sessions off the machine's own ChatGPT login and Codex plugins, so all their traffic leaves through the Account Pooler. Created by archiving change core-codex-pool-no-machine-login.

## Requirements

### Requirement: A pooled Codex thread does not use the machine's login

When the Codex bridge routes a session through the Account Pooler, it SHALL launch Codex with an in-memory credential store, so that Codex neither reads nor writes the machine's stored ChatGPT login, and with Codex plugins turned off, so that Codex makes no plugin calls outside the pool. A session that is not routed through the pool SHALL launch as before.

#### Scenario: Pooled launch on a machine with a ChatGPT login

- **WHEN** a Codex session starts with the pool base URL and pass, and `~/.codex/auth.json` holds a ChatGPT login
- **THEN** the launch arguments include `cli_auth_credentials_store="ephemeral"` and `features.plugins=false`, Codex sends nothing to chatgpt.com, auth.openai.com or GitHub, and the file is unchanged

#### Scenario: Unpooled launch

- **WHEN** either the pool base URL or the pass is missing or empty
- **THEN** the launch is `codex app-server` with no added arguments
