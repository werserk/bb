## 1. Bridge

- [ ] 1.1 Add `-c cli_auth_credentials_store="ephemeral"` (and, for option B, `-c features.plugins=false`) to the pooled launch in `resolveAppServerLaunch`.
- [ ] 1.2 Extend `app-server-launch.test.ts`: the pooled launch contains the new arguments; the unpooled and neutralised launches stay `["app-server"]`.
- [ ] 1.3 Gate: provider-codex typecheck and unit tests; repeat the leak test with the flags as built.

## 2. Release and check (owner)

- [ ] 2.1 Ship with the next fork release (owner's yes).
- [ ] 2.2 One pooled Codex thread on the cheapest model: a reply, a tool call, bundled plugins present (option A); `~/.codex/auth.json` mtime unchanged.
