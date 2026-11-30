import { useState, type ReactNode } from "react";
import { ProviderUsageStatusContent, type UsageStoreSnapshot } from "./app.js";
import { UsageSettingsContent } from "./settings.js";
import type {
  ProviderUsage,
  UsageMachine,
  UsageProvider,
  UsageSnapshot,
} from "./usage-schema.js";
import {
  budgetSnapshot,
  claudeCodeLogoUrl,
  codexLogoUrl,
  cursorLogoUrl,
  fullReturningSnapshot,
  liveSnapshot,
  longChipSnapshot,
  monthlyBudgetSnapshot,
  newAccountSnapshot,
  opencodeLogoUrl,
  panelSnapshot,
  singleAccountSnapshot,
  sourceErrorSnapshot,
  stalePoolSnapshot,
  STORY_NOW,
} from "./usage-story-fixtures.js";

export default { title: "plugins/Provider usage" };

type ScenarioName =
  | "healthy"
  | "mixedPool"
  | "live"
  | "emptyPool"
  | "loading"
  | "loadFailed"
  | "accountsLoading"
  | "offline"
  | "authentication"
  | "missingProvider"
  | "failedRefresh";

function futureIso(hours: number): string {
  return new Date(Date.now() + hours * 60 * 60_000).toISOString();
}

function provider(
  id: string,
  providerId: string,
  usage: ProviderUsage | null,
): UsageProvider {
  const isClaude = providerId === "claude-code";
  const displayName = isClaude ? "Claude Code" : "Codex";
  return {
    id,
    providerId,
    accountLabel: `${id}@example.com`,
    displayName,
    logoUrl: isClaude ? claudeCodeLogoUrl : codexLogoUrl,
    icon: null,
    strings: {
      iconTint: isClaude ? { light: "#D97757", dark: "#E38A6E" } : null,
    },
    signInHint: "Sign in to this account in the provider’s settings.",
    expiredHint: "Sign in again in the provider’s settings.",
    usage,
  };
}

function measured(
  email: string,
  usedPercent: number,
  planLabel: string,
): ProviderUsage {
  return {
    status: "ok",
    accountEmail: email,
    planLabel,
    windows: [
      {
        label: "Weekly limit",
        usedPercent,
        resetsAt: futureIso(usedPercent > 90 ? 18 : 83),
        cost: null,
      },
    ],
  };
}

function machine(
  id: string,
  displayName: string,
  providers: UsageProvider[],
  overrides: Partial<UsageMachine> = {},
): UsageMachine {
  return {
    id,
    displayName,
    status: "connected",
    providers,
    error: null,
    ...overrides,
  };
}

const healthyPool = machine("source:account-pool", "Account Pooler", [
  provider("alex-codex", "codex", measured("alex@example.com", 28, "Pro")),
  provider("sam-codex", "codex", measured("sam@example.com", 86, "Team")),
  provider(
    "team-claude",
    "claude-code",
    measured("team@example.com", 97, "Ultra"),
  ),
]);
const healthyMachine = machine("host-m4", "Michael-M4", [
  provider("local-codex", "codex", measured("local@example.com", 17, "Pro")),
]);

function twoWindows(
  email: string,
  fiveHour: number,
  weekly: number,
  planLabel: string,
): ProviderUsage {
  return {
    status: "ok",
    accountEmail: email,
    planLabel,
    windows: [
      {
        label: "Five-hour limit",
        usedPercent: fiveHour,
        resetsAt: futureIso(3),
        cost: null,
      },
      {
        label: "Weekly limit",
        usedPercent: weekly,
        resetsAt: futureIso(83),
        cost: null,
      },
    ],
  };
}

const mixedPool = machine("source:account-pool", "Account Pooler", [
  provider("alex", "codex", twoWindows("alex@example.com", 12, 28, "Pro")),
  provider("sam", "codex", twoWindows("sam@example.com", 64, 86, "Team")),
  provider("ops", "codex", { status: "expired" }),
  provider(
    "team",
    "claude-code",
    twoWindows("team@example.com", 97, 71, "Ultra"),
  ),
  provider(
    "research-long-account-name",
    "claude-code",
    twoWindows("research@example.com", 5, 41, "Max (5x)"),
  ),
  provider("backup", "claude-code", { status: "unauthenticated" }),
]);

const liveProviders = {
  codex: { displayName: "Codex", logoUrl: codexLogoUrl, iconTint: null },
  "claude-code": {
    displayName: "Claude Code",
    logoUrl: claudeCodeLogoUrl,
    iconTint: { light: "#D97757", dark: "#D97757" },
  },
  "acp-cursor": {
    displayName: "Cursor",
    logoUrl: cursorLogoUrl,
    iconTint: { light: "#111827", dark: "#F5F5F5" },
  },
  "acp-opencode": {
    displayName: "opencode",
    logoUrl: opencodeLogoUrl,
    iconTint: { light: "#2563EB", dark: "#2563EB" },
  },
};

function liveAccount(
  id: string,
  providerId: keyof typeof liveProviders,
  accountLabel: string | null,
  usage: ProviderUsage | null,
): UsageProvider {
  const { displayName, logoUrl, iconTint } = liveProviders[providerId];
  return {
    id,
    providerId,
    accountLabel,
    displayName,
    logoUrl,
    icon: null,
    strings: { iconTint },
    signInHint: `Sign in to ${displayName} on the machine.`,
    expiredHint: `Your ${displayName} session expired. Sign in again, then reload.`,
    usage,
  };
}

function liveUsage(
  email: string,
  planLabel: string,
  windows: [string, number, number][],
): ProviderUsage {
  return {
    status: "ok",
    accountEmail: email,
    planLabel,
    windows: windows.map(([label, usedPercent, resetHours]) => ({
      label,
      usedPercent,
      resetsAt: futureIso(resetHours),
      cost: null,
    })),
  };
}

const liveCodexWork = liveUsage("work@example.com", "Pro", [
  ["Weekly limit", 74, 95.6],
]);
const liveClaude = liveUsage("personal@example.com", "Ultra", [
  ["Five-hour limit", 7, 2.8],
  ["Weekly limit", 10, 146.3],
  ["Weekly · Fable", 0, 146.3],
]);

const liveMachines = [
  machine("host-m4", "M4", [
    liveAccount("m4-codex", "codex", null, liveCodexWork),
    liveAccount("m4-claude", "claude-code", null, liveClaude),
    liveAccount("m4-opencode", "acp-opencode", null, {
      status: "unauthenticated",
    }),
    liveAccount(
      "m4-cursor",
      "acp-cursor",
      null,
      liveUsage("personal@example.com", "Free", [["Plan usage", 5, 413]]),
    ),
  ]),
  machine("host-m5", "M5", [
    liveAccount("m5-codex", "codex", null, liveCodexWork),
    liveAccount("m5-claude", "claude-code", null, {
      status: "unauthenticated",
    }),
    liveAccount("m5-cursor", "acp-cursor", null, null),
  ]),
  machine(
    "host-intel",
    "Intel",
    [
      liveAccount("intel-codex", "codex", null, null),
      liveAccount("intel-claude", "claude-code", null, null),
    ],
    { status: "disconnected" },
  ),
  machine("source:account-pool", "Account Pooler", [
    liveAccount("pool-codex-work", "codex", "work@example.com", liveCodexWork),
    liveAccount(
      "pool-codex-personal",
      "codex",
      "personal@example.com",
      liveUsage("personal@example.com", "Pro", [["Weekly limit", 61, 48.3]]),
    ),
    liveAccount(
      "pool-claude-personal",
      "claude-code",
      "personal@example.com",
      liveUsage("personal@example.com", "Ultra", [
        ["Five-hour limit", 7, 2.8],
        ["Weekly limit", 9, 146.3],
        ["Weekly · Fable", 0, 146.3],
      ]),
    ),
  ]),
];

const scenarios: Record<
  Exclude<ScenarioName, "loading" | "loadFailed">,
  UsageSnapshot
> = {
  healthy: { machines: [healthyMachine, healthyPool] },
  mixedPool: { machines: [healthyMachine, mixedPool] },
  live: { machines: liveMachines },
  accountsLoading: {
    machines: [
      machine("source:account-pool", "Account Pooler", [
        provider("alex", "codex", null),
        provider("sam", "codex", null),
        provider("team", "claude-code", null),
      ]),
    ],
  },
  emptyPool: {
    machines: [
      healthyMachine,
      machine("source:account-pool", "Account Pooler", []),
    ],
  },
  offline: {
    machines: [
      machine("host-studio", "Studio", [healthyMachine.providers[0]!], {
        status: "disconnected",
      }),
    ],
  },
  authentication: {
    machines: [
      machine("source:account-pool", "Account Pooler", [
        provider("signed-out", "codex", { status: "unauthenticated" }),
        provider("expired", "codex", { status: "expired" }),
      ]),
    ],
  },
  missingProvider: {
    machines: [
      machine("host-m4", "Michael-M4", [
        provider("missing", "codex", { status: "not_installed" }),
      ]),
    ],
  },
  failedRefresh: {
    machines: [
      machine("source:account-pool", "Account Pooler", [
        provider("cached", "codex", measured("cached@example.com", 64, "Pro")),
      ]),
    ],
  },
};

function storySnapshot(name: ScenarioName): UsageStoreSnapshot {
  if (name === "loading") {
    return { data: null, error: null, isRefreshing: true };
  }
  if (name === "loadFailed") {
    return {
      data: null,
      error: "Couldn’t refresh usage.",
      isRefreshing: false,
    };
  }
  return {
    data: scenarios[name],
    error: name === "failedRefresh" ? "Couldn’t refresh usage." : null,
    isRefreshing: name === "accountsLoading",
  };
}

function SettingsPreview({ scenario }: { scenario: ScenarioName }) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const machines =
    scenario === "loading" || scenario === "loadFailed"
      ? []
      : scenarios[scenario].machines;
  return (
    <div className="min-h-56 w-full max-w-3xl rounded-lg bg-background p-5">
      <UsageSettingsContent
        machines={machines}
        selectedId={selectedId}
        loading={scenario === "loading"}
        error={scenario === "failedRefresh" || scenario === "loadFailed"}
        onSelect={setSelectedId}
        onRefresh={() => {}}
      />
    </div>
  );
}

function FooterPreview({ scenario }: { scenario: ScenarioName }) {
  return (
    <div className="w-[303px] overflow-hidden rounded-xl border border-sidebar-border bg-sidebar text-sidebar-foreground">
      <ProviderUsageStatusContent
        pluginId="bb--provider-usage"
        dismiss={() => {}}
        snapshot={storySnapshot(scenario)}
        refreshEnabled={false}
      />
    </div>
  );
}

const descriptions: Record<ScenarioName, string> = {
  healthy: "Multiple pooled accounts with provider grouping and quota badges.",
  live: "Usage captured from a real bb server, with emails anonymized.",
  mixedPool:
    "Six pooled accounts across providers with two windows and sign-in states.",
  emptyPool: "Account Pooler is enabled and selectable but has no accounts.",
  loading: "The initial usage request has not completed.",
  loadFailed: "The initial usage request failed with no cached data.",
  accountsLoading: "Accounts are known but their first measurement is pending.",
  offline: "The selected persistent machine is currently disconnected.",
  authentication: "Signed-out and expired accounts remain distinct.",
  missingProvider: "The selected machine does not have the provider installed.",
  failedRefresh:
    "The latest refresh failed while cached measurements remain visible.",
};

const storyRows: readonly { label: string; scenario: ScenarioName }[] = [
  { label: "healthy", scenario: "healthy" },
  { label: "mixed pool", scenario: "mixedPool" },
  { label: "live pool", scenario: "live" },
  { label: "empty account pool", scenario: "emptyPool" },
  { label: "loading", scenario: "loading" },
  { label: "load failed", scenario: "loadFailed" },
  { label: "accounts loading", scenario: "accountsLoading" },
  { label: "offline machine", scenario: "offline" },
  { label: "authentication", scenario: "authentication" },
  { label: "missing provider", scenario: "missingProvider" },
  { label: "failed refresh", scenario: "failedRefresh" },
];

function ScenarioRows({
  children,
}: {
  children: (scenario: ScenarioName) => ReactNode;
}) {
  return (
    <div className="m-6 flex flex-col rounded-md">
      {storyRows.map(({ label, scenario }) => (
        <div
          key={scenario}
          className="grid grid-cols-[180px_minmax(0,1fr)] items-start gap-x-4 px-4 py-3"
        >
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="text-sm text-muted-foreground">{label}</span>
            <span className="text-xs break-words text-muted-foreground">
              {descriptions[scenario]}
            </span>
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            {children(scenario)}
          </div>
        </div>
      ))}
    </div>
  );
}

export function CompactSettingsActions() {
  const cases = [
    { label: "No sources: refresh stays beside heading", machines: [] },
    {
      label: "One machine: refresh stays beside heading",
      machines: [healthyMachine],
    },
    {
      label: "Multiple sources: picker and refresh may stack",
      machines: [healthyMachine, healthyPool],
    },
  ];
  return (
    <div className="space-y-8 p-5">
      {cases.map(({ label, machines }) => (
        <div key={label} className="space-y-3">
          <h2 className="text-sm font-semibold">{label}</h2>
          <div className="flex flex-wrap items-start gap-6">
            {[352, 390].map((width) => (
              <div key={width} style={{ width }} className="space-y-3">
                <p className="text-xs text-muted-foreground">
                  {width}px container
                </p>
                <UsageSettingsContent
                  machines={machines}
                  selectedId={null}
                  loading={false}
                  error={false}
                  onSelect={() => {}}
                  onRefresh={() => {}}
                />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export function Settings() {
  return (
    <ScenarioRows>
      {(scenario) => <SettingsPreview scenario={scenario} />}
    </ScenarioRows>
  );
}

function LivePreview({ machine }: { machine: UsageMachine }) {
  return (
    <div className="w-[303px] overflow-hidden rounded-xl border border-sidebar-border bg-sidebar text-sidebar-foreground">
      <ProviderUsageStatusContent
        pluginId="bb--provider-usage"
        dismiss={() => {}}
        snapshot={{
          data: { machines: [machine] },
          error: null,
          isRefreshing: false,
        }}
        refreshEnabled={false}
      />
    </div>
  );
}

export function LiveServer() {
  return (
    <div className="m-6 flex flex-wrap items-start gap-4">
      {liveMachines.map((machine) => (
        <LivePreview key={machine.id} machine={machine} />
      ))}
    </div>
  );
}

export function Disclosure() {
  return (
    <ScenarioRows>
      {(scenario) => <FooterPreview scenario={scenario} />}
    </ScenarioRows>
  );
}

function HPreview({
  snapshot,
  width = 344,
  error = null,
}: {
  snapshot: UsageSnapshot;
  width?: number;
  error?: string | null;
}) {
  return (
    <div
      data-usage-story=""
      style={{ width }}
      className="overflow-hidden rounded-xl border border-sidebar-border bg-sidebar text-sidebar-foreground"
    >
      <ProviderUsageStatusContent
        pluginId="bb--provider-usage"
        dismiss={() => {}}
        snapshot={{ data: snapshot, error, isRefreshing: false }}
        refreshEnabled={false}
        now={STORY_NOW}
      />
    </div>
  );
}

function HStory({ children }: { children: ReactNode }) {
  return <div className="m-6 inline-block">{children}</div>;
}

export function HPanel() {
  return (
    <HStory>
      <HPreview snapshot={panelSnapshot} />
    </HStory>
  );
}

export function HPanelNarrow() {
  return (
    <HStory>
      <HPreview snapshot={panelSnapshot} width={304} />
    </HStory>
  );
}

export function HBudget() {
  return (
    <HStory>
      <HPreview snapshot={budgetSnapshot} />
    </HStory>
  );
}

export function HMonthlyBudget() {
  return (
    <HStory>
      <HPreview snapshot={monthlyBudgetSnapshot} width={282} />
    </HStory>
  );
}

export function HLive() {
  return (
    <HStory>
      <HPreview snapshot={liveSnapshot} />
    </HStory>
  );
}

export function HStalePool() {
  return (
    <HStory>
      <HPreview snapshot={stalePoolSnapshot} />
    </HStory>
  );
}

export function HFullAccountReturning() {
  return (
    <HStory>
      <HPreview snapshot={fullReturningSnapshot} />
    </HStory>
  );
}

export function HNewAccount() {
  return (
    <HStory>
      <HPreview snapshot={newAccountSnapshot} />
    </HStory>
  );
}

export function HSourceError() {
  return (
    <HStory>
      <HPreview snapshot={sourceErrorSnapshot} />
    </HStory>
  );
}

export function HOneAccountProvider() {
  return (
    <HStory>
      <HPreview snapshot={singleAccountSnapshot} />
    </HStory>
  );
}

export function HLongChipWidths() {
  return (
    <div className="m-6 flex flex-col gap-6">
      {[282, 363, 540].map((width) => (
        <div key={width} data-grid-width={width} className="space-y-1">
          <div className="text-xs text-muted-foreground">{width}px</div>
          <HPreview snapshot={longChipSnapshot} width={width} />
        </div>
      ))}
    </div>
  );
}

export function HGridWidths() {
  return (
    <div className="m-6 flex flex-col gap-6">
      {[200, 300, 363, 460, 540, 640].map((width) => (
        <div key={width} data-grid-width={width} className="space-y-1">
          <div className="text-xs text-muted-foreground">{width}px</div>
          <HPreview snapshot={panelSnapshot} width={width} />
        </div>
      ))}
    </div>
  );
}
