# Provider usage

Shows usage from enabled usage-source plugins in the sidebar footer's **Usage**
popover: a grid of tiles, three per row, one per account across every machine
and shared source (such as Account Pooler), ordered by provider and then by
account. A tile shows the provider icon, the account name (the email's local
part) and its plan. Its big ring shows the weekly window, or the most used
all-models window when there is no weekly one (with that window's short name
under the percent). Inside it, a thin even-pace arc shows how much of the
window has elapsed (five-hour, daily and weekly windows, including custom
windows whose label names one of these lengths; none for unknown lengths, a
missing reset or a full window). A small ring shows the five-hour window when
it is not already the big one. Rings are neutral below 90 %, amber from 90 %
and red when full. A tile is full when any of its rings is full: it is tinted
red and its bottom line says when it is back (the later reset when both are
full); otherwise the bottom line shows the big window's reset. A legend names
7d, 5h and even pace.

Providers that report only dollar budgets get a budget tile: the ring is the
budget used, the centre shows what is left, and the bottom line shows today's
spend when a daily cost window exists (the budget itself or another one),
otherwise the limit. Unavailable accounts show a dashed ring with `!` and a
short action chip: **Sign in** for a signed-out or expired account, the HTTP
code and **Fix** when the message names an HTTP status, **Key · Fix** for a
shared key source without an account identity (never Sign in), else **Fix**.
An account with no first reading shows a dashed `–` ring and "no reading yet";
an observed account that reports no limits says so. Every tile has a tooltip
(300 ms on hover, immediate on keyboard focus; Escape closes only the tooltip)
with every window's percent or dollars and reset, the error and any failure
or staleness.

Account states: ready, full (an all-models window at 100 % whose reset has
not passed), new (no first reading: a source reports `ok` with no windows and a
null `observedAt`) and unavailable (signed out of a shared account, expired, or
a failed collection). Disabled pool accounts are not published by Account
Pooler and never appear. Host entries that are signed out or not installed are
hidden; expired and failing host entries are shown as errors. A source whose
resource list fails shows a compact error line, even when other sources work.
Failed refreshes keep the last measurements with a retry notice, and
unavailable usage is never shown as 0 %. Readings older than 15 minutes (three
missed five-minute pool refreshes) are stale: both ring percentages get a `~`
and the header shows their age.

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
