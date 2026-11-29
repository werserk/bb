# Provider usage

Shows usage from enabled usage-source plugins in the sidebar footer's **Usage**
popover. The popover has one section per provider across every machine and shared
source (such as Account Pooler). Each section shows one composite bar per window
(five-hour, weekly and any other all-models window), with one equal slot per
account: a full slot is red, an account with no reading is dashed, and a stale
reading is hatched with a `~` and its age. The right side shows open/total
accounts and the nearest reset, or a red clock for the next full account to
return. The section header counts ready accounts and names new and unavailable
ones. Per-account rows (plan, per-window values, model windows such as
Weekly · Fable, and spend windows) stay collapsed until the section is
expanded. Every slot, count and reset has a tooltip (300 ms on hover, immediate
on keyboard focus; Escape closes only the tooltip).

Providers that report only dollar budgets are collected under **API keys** with
a budget bar; a provider that also reports percent windows keeps them in its own
section. A source that has never produced a reading is listed last with its
error. Account states: ready, full (an all-models window at 100 % whose reset
has not passed), new (no first reading: a source reports `ok` with no windows
and a null `observedAt`) and unavailable (signed out of a shared account,
expired, or a failed collection). Host entries that are signed out or not
installed are hidden; expired and failing host entries are shown as errors.
A source whose resource list fails shows a compact error line, even when other
sources work. Failed refreshes keep the last measurements with a retry notice,
and unavailable usage is never shown as 0 %. Readings older than 15 minutes
(three missed five-minute pool refreshes) are marked stale.

Settings → Installed plugins → Provider usage contains the usage page, using its
full-size provider groups with email-labeled accounts and fetching only resources
in the selected pool or machine. Both surfaces share the plugin’s aggregation and
cache. Neither display is required for source plugins to publish their usage.

Use `bb plugin rpc list --method provider-usage.v1.listResources --json` to find sources
and `bb plugin rpc inspect <plugin-id> provider-usage.v1.listResources --json`
to inspect their published contracts. RPC calls accept JSON through
`--input-file`. See the Plugin Guide for the contract API.

`bb settings usage --json` and `bb.sdk.system.usageLimits()` remain the
host-local provider-maintenance view; they do not aggregate shared pool accounts.

Codex, Claude Code, and ACP provider plugins explicitly implement the usage contract
for their own providers. Account Pooler implements it for shared accounts. The
contract is owned here and copied into each source; no additional adapter plugin,
provider-kit helper, or core runtime convention is required. Other providers must
explicitly implement the contract to appear in these displays.

OpenCode's host-local source reports OpenCode Go subscription limits when a Go
Console account or API key is configured on the selected machine. Its five-hour, weekly, and monthly
windows come from Go's usage API. Other providers used through OpenCode and Zen
pay-as-you-go spending are not included.

Known provider-issued account identities are deduplicated within a provider
(the popover merges across machines and sources; the settings page within the
selected location), keeping the fresher reading. Unknown identities are never
merged by email. Structured plan and quota
window metadata give both displays consistent labels.

Provider Usage is enabled by default for newly registered installations. Existing
explicit enable/disable choices are preserved. Right-click the footer shortcut and
choose **Hide** to move it into **More**. Settings → Appearance → Sidebar footer
controls order and visibility for every footer action. The usage settings page
remains available. These preferences belong to BB, not the plugin.
