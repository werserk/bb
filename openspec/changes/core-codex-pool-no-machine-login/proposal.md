# Pooled Codex threads do not use the machine's ChatGPT login

## Why

A Codex thread routed through the Account Pooler sends its model calls through the hub, under the pool's account. Codex itself still loads the machine's own ChatGPT login from `~/.codex/auth.json` and acts under it, directly from the machine's address. The owner wants pooled accounts isolated from each other and from the machine (decision 2026-11-29).

What a pooled Codex 0.167.1 sends outside the hub. Method: the bridge's exact pool launch flags; a sink as the model base URL and as `HTTPS_PROXY`; a throwaway `CODEX_HOME` with a synthetic ChatGPT login (unsigned JWT, fake ids; the sink refuses every tunnel, so nothing left the machine); `RUST_LOG=debug` for the URLs.

| Launch | Outside the hub |
|---|---|
| today's flags, no login | 2 × chatgpt.com (plugin catalog: `plugins/featured`, `plugins/export/curated`), `github.com` + `api.github.com` (curated plugin repo sync) |
| today's flags, logged in | 20 × chatgpt.com under the login (`backend-api/ps/mcp` apps, `ps/plugins/installed|suggested|list`, featured), 6 × `auth.openai.com/oauth/token` (token refresh) |
| + `cli_auth_credentials_store="ephemeral"`, logged in | as without a login: the 4 anonymous plugin catalog calls only; `auth.json` untouched |
| + ephemeral + `features.plugins=false`, logged in | **none** |

`requires_openai_auth` true or false made no difference to these calls (checked). The hub authenticates the pass from `x-bb-account-pool-token` and replaces the authorization with the account's own (Account Pooler hub), so a pooled Codex needs no login of its own. Pooled sessions already skip `account/rateLimits/read` (`quotaRecoveryAllowed`, `bridge.ts`).

## What Changes

- `resolveAppServerLaunch` adds `-c cli_auth_credentials_store="ephemeral"` when it routes through the pool. Codex then keeps credentials in memory only and does not read or write `~/.codex/auth.json`, so the machine's login is neither used nor changed. Threads outside the pool are unchanged.
- It also adds `-c features.plugins=false` (owner, 2026-11-29: bb supplies the tools centrally, Codex needs no plugins of its own). This removes the remaining anonymous catalog calls.
- bb's own tools reach Codex as app-server dynamic tools, not as Codex plugins (`session-params.ts`), and MCP servers from `config.toml` still start with plugins off (checked: a probe server started under both settings).

## Cost in pooled Codex threads

- ChatGPT-connected plugins and apps stop working: they act under a ChatGPT login (on this machine `gmail`, `google-calendar`, `google-drive`, `github`, `figma`, `canva` from `openai-curated`). They are exactly the traffic that linked the machine's account to the pool. **inferred** from the calls above.
- Codex's own bundled and runtime plugins are off too (on this machine `browser`, `chrome`, `unified-computer-use`, `visualize`, `codex-app-tools`, `documents`, `pdf`, `spreadsheets`, `presentations`, `hyperframes`). bb covers these through its own tools and skills.
- Threads outside the pool, and Codex run directly in a terminal, keep the login and every plugin.

## Capabilities

### New Capabilities

- `core-codex-pool-isolation`: a pooled Codex thread acts only under the pool's account.

## Impact

- Code: `plugins/provider-codex/src/bridge/bridge.ts` (+4 argument lines) and `bridge/app-server-launch.test.ts`.
- Release class: a provider bridge change in the core fork; no data, migration or protocol change. It reaches daily only with a fork release, which needs the owner's yes.
- Upstream: not proposed for now (it changes behaviour for every pool user); can be offered later as an option.
- Gate: provider-codex unit tests and typecheck; the leak test above repeated against the built bridge flags; after release one pooled Codex thread on the cheapest model (send, a tool call, image generation if cheap), and `~/.codex/auth.json` mtime unchanged.
