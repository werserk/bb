## 1. Bridge

- [x] 1.1 Add `-c cli_auth_credentials_store="ephemeral"` and `-c features.plugins=false` to the pooled launch in `resolveAppServerLaunch`.
- [x] 1.2 Extend `app-server-launch.test.ts`: the pooled launch contains the new arguments; the unpooled and neutralised launches stay `["app-server"]`.
- [x] 1.3 Gate: provider-codex typecheck and unit tests; repeat the leak test with the flags as built.

## 2. Release and check (owner)

- [x] 2.1 Ship with the next fork release (owner's yes). Released as .12, fork/main 334a118374, receipt `20261129T013320Z` (owner in thr_97g9hybtcz, `--now`); still live in .16.
- [x] 2.2 One pooled Codex thread on the cheapest model: a reply, a tool call, bb tools and config MCP servers present, no Codex plugins; `~/.codex/auth.json` mtime unchanged. Checked live in thr_kt8sif9zia on .12: the thread listed bb tools and config MCP servers and no Codex plugin tools; `~/.codex/auth.json` mtime 2026-11-20 13:17:06 before and after.
