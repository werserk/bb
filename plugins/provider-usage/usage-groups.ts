import type {
  UsageMachine,
  UsageProvider,
  UsageSnapshot,
  UsageWindow,
  UsageWindowKind,
} from "./usage-schema.js";

export const STALE_AFTER_MS = 15 * 60_000;

const COMPOSITE_KINDS = ["five-hour", "weekly"] as const;

export type AccountState = "ready" | "full" | "new" | "error";

export interface GroupedWindow {
  key: string;
  short: string;
  label: string;
  kind: UsageWindowKind;
  model: string | null;
  usedPercent: number;
  resetsAt: string | null;
  cost: UsageWindow["cost"];
  full: boolean;
}

export interface GroupedAccount {
  id: string;
  providerId: string;
  label: string;
  planLabel: string | null;
  state: AccountState;
  stale: boolean;
  ageMs: number | null;
  observedAt: number | null;
  scope: "shared" | "host";
  accountKey: string | null;
  message: string | null;
  backAt: string | null;
  windows: GroupedWindow[];
}

export type SlotKind = "open" | "full" | "nodata";

export interface CompositeSlot {
  account: GroupedAccount;
  kind: SlotKind;
  window: GroupedWindow | null;
  reason: "new" | "error" | "not-reported" | null;
}

export interface CompositeRow {
  key: string;
  short: string;
  label: string;
  slots: CompositeSlot[];
  open: number;
  total: number;
  nextBack: CompositeSlot | null;
  nearestReset: CompositeSlot | null;
  stale: boolean;
}

export interface QuotaSection {
  kind: "quota";
  key: string;
  providerId: string;
  provider: UsageProvider;
  accounts: GroupedAccount[];
  rows: CompositeRow[];
  single: boolean;
  ready: number;
  total: number;
  counts: Record<AccountState, number>;
  staleAgeMs: number | null;
}

export interface BudgetSection {
  kind: "budget";
  key: "api-keys";
  accounts: Array<GroupedAccount & { provider: UsageProvider }>;
  staleAgeMs: number | null;
}

export type UsageSection = QuotaSection | BudgetSection;

export interface SourceError {
  id: string;
  label: string;
  message: string;
}

export interface UsageGroups {
  sections: UsageSection[];
  sourceErrors: SourceError[];
  staleAgeMs: number | null;
  staleScope: "shared" | "host" | null;
}

interface Candidate {
  entry: UsageProvider;
  machine: UsageMachine;
  scope: "shared" | "host";
  order: number;
}

function entryScope(
  entry: UsageProvider,
  machine: UsageMachine,
): "shared" | "host" {
  return entry.scope ?? (machine.id.startsWith("source:") ? "shared" : "host");
}

function shown(candidate: Candidate): boolean {
  if (candidate.scope === "shared") return true;
  const status = candidate.entry.usage?.status;
  return status === undefined
    ? (candidate.entry.failure ?? null) !== null
    : status === "ok" || status === "expired" || status === "error";
}

function better(a: Candidate, b: Candidate): Candidate {
  const okA = a.entry.usage?.status === "ok";
  const okB = b.entry.usage?.status === "ok";
  if (okA !== okB) return okA ? a : b;
  const atA = a.entry.observedAt ?? -1;
  const atB = b.entry.observedAt ?? -1;
  if (atA !== atB) return atA > atB ? a : b;
  return a.scope === "shared" || b.scope !== "shared" ? a : b;
}

const KIND_SHORT: Record<UsageWindowKind, string> = {
  "five-hour": "5h",
  daily: "1d",
  weekly: "7d",
  custom: "",
};

function shortWindow(window: UsageWindow): string {
  const kind = window.kind ?? "custom";
  if (kind !== "custom") return KIND_SHORT[kind];
  const label = window.label.replace(/ · stale$/u, "");
  if (/^five-hour limit$|^5 hours?$/iu.test(label)) return "5h";
  if (/^weekly limit$|^week(ly)?$/iu.test(label)) return "7d";
  if (/^daily limit$|^day$/iu.test(label)) return "1d";
  if (/^monthly limit$|^month(ly)?$|^30 days?$/iu.test(label)) return "30d";
  return label;
}

function resetPassed(resetsAt: string | null, now: number): boolean {
  return resetsAt !== null && Date.parse(resetsAt) <= now;
}

function groupedWindow(window: UsageWindow, now: number): GroupedWindow {
  const kind = window.kind ?? "custom";
  const model = window.model ?? null;
  const short = shortWindow(window);
  return {
    key: `${kind === "custom" ? window.label : kind}\u0000${model ?? ""}`,
    short,
    label: window.label,
    kind,
    model,
    usedPercent: window.usedPercent,
    resetsAt: window.resetsAt,
    cost: window.cost,
    full: window.usedPercent >= 100 && !resetPassed(window.resetsAt, now),
  };
}

function inferredKind(window: GroupedWindow): UsageWindowKind {
  if (window.kind !== "custom") return window.kind;
  if (window.short === "5h") return "five-hour";
  if (window.short === "7d") return "weekly";
  if (window.short === "1d") return "daily";
  return "custom";
}

function latestReset(windows: GroupedWindow[]): string | null {
  let latest: string | null = null;
  for (const window of windows) {
    if (window.resetsAt === null) return null;
    if (latest === null || Date.parse(window.resetsAt) > Date.parse(latest))
      latest = window.resetsAt;
  }
  return latest;
}

function statusMessage(entry: UsageProvider): string | null {
  switch (entry.usage?.status) {
    case "unauthenticated":
      return "Signed out";
    case "expired":
      return "Session expired";
    case "not_installed":
      return "Not installed";
    case "error":
      return entry.usage.message;
    default:
      return null;
  }
}

function groupedAccount(
  candidate: Candidate,
  now: number,
  staleAfterMs: number,
): GroupedAccount {
  const { entry, machine, scope } = candidate;
  const usage = entry.usage;
  const ok = usage?.status === "ok" ? usage : null;
  const windows = ok?.windows.map((window) => groupedWindow(window, now)) ?? [];
  const observedAt = entry.observedAt ?? null;
  const ageMs = observedAt === null ? null : Math.max(0, now - observedAt);
  const failure = entry.failure ?? null;
  let state: AccountState;
  let message: string | null = null;
  let backAt: string | null = null;
  if (ok === null) {
    message = statusMessage(entry) ?? failure;
    state = message === null ? "new" : "error";
  } else if (observedAt === null && windows.length === 0) {
    message = failure;
    state = failure === null ? "new" : "error";
  } else {
    message = failure;
    const full = windows.filter(
      (window) => window.model === null && window.cost === null && window.full,
    );
    state = full.length > 0 ? "full" : "ready";
    backAt = latestReset(full);
  }
  const label =
    entry.accountLabel ??
    ok?.accountEmail ??
    (scope === "host"
      ? `${entry.displayName} · ${machine.displayName}`
      : entry.displayName);
  return {
    id: entry.id,
    providerId: entry.providerId,
    label,
    planLabel: ok?.planLabel ?? null,
    state,
    stale: ok !== null && ageMs !== null && ageMs > staleAfterMs,
    ageMs,
    observedAt,
    scope,
    accountKey: entry.accountKey ?? null,
    message,
    backAt,
    windows,
  };
}

function compositeWindowOf(
  account: GroupedAccount,
  kind: UsageWindowKind,
): GroupedWindow | null {
  return (
    account.windows.find(
      (window) =>
        window.model === null &&
        window.cost === null &&
        inferredKind(window) === kind,
    ) ?? null
  );
}

function earliest(
  slots: CompositeSlot[],
  pick: (slot: CompositeSlot) => boolean,
): CompositeSlot | null {
  let best: CompositeSlot | null = null;
  for (const slot of slots) {
    if (!pick(slot) || slot.window?.resetsAt == null) continue;
    if (
      best === null ||
      Date.parse(slot.window.resetsAt) < Date.parse(best.window!.resetsAt!)
    )
      best = slot;
  }
  return best;
}

function compositeRow(
  key: string,
  accounts: GroupedAccount[],
  find: (account: GroupedAccount) => GroupedWindow | null,
): CompositeRow | null {
  let reference: GroupedWindow | null = null;
  const slots = accounts.map((account): CompositeSlot => {
    if (account.state === "new" || account.state === "error")
      return {
        account,
        kind: "nodata",
        window: null,
        reason: account.state,
      };
    const window = find(account);
    if (window === null)
      return { account, kind: "nodata", window: null, reason: "not-reported" };
    reference ??= window;
    return {
      account,
      kind: window.full ? "full" : "open",
      window,
      reason: null,
    };
  });
  if (reference === null) return null;
  const ref: GroupedWindow = reference;
  const open = slots.filter((slot) => slot.kind === "open");
  return {
    key,
    short: ref.short,
    label: ref.label.replace(/ · stale$/u, ""),
    slots,
    open: open.length,
    total: slots.length,
    nextBack: earliest(slots, (slot) => slot.kind === "full"),
    nearestReset: earliest(slots, (slot) => slot.kind === "open"),
    stale: slots.some((slot) => slot.account.stale && slot.kind !== "nodata"),
  };
}

function maxAge(accounts: GroupedAccount[]): number | null {
  let age: number | null = null;
  for (const account of accounts)
    if (account.stale && account.ageMs !== null)
      age = Math.max(age ?? 0, account.ageMs);
  return age;
}

function quotaSection(
  providerId: string,
  provider: UsageProvider,
  accounts: GroupedAccount[],
): QuotaSection {
  const single = accounts.length === 1;
  const rows: CompositeRow[] = [];
  if (single) {
    const account = accounts[0]!;
    for (const window of account.windows) {
      if (window.model !== null || window.cost !== null) continue;
      const row = compositeRow(
        window.key,
        accounts,
        (candidate) =>
          candidate.windows.find((item) => item.key === window.key) ?? null,
      );
      if (row !== null) rows.push(row);
    }
  } else {
    for (const kind of COMPOSITE_KINDS) {
      const row = compositeRow(kind, accounts, (account) =>
        compositeWindowOf(account, kind),
      );
      if (row !== null) rows.push(row);
    }
    const keys = new Set<string>();
    for (const account of accounts)
      for (const window of account.windows)
        if (
          window.model === null &&
          window.cost === null &&
          !COMPOSITE_KINDS.some((kind) => kind === inferredKind(window))
        )
          keys.add(window.key);
    for (const key of keys) {
      const row = compositeRow(
        key,
        accounts,
        (account) =>
          account.windows.find((window) => window.key === key) ?? null,
      );
      if (row !== null) rows.push(row);
    }
  }
  const counts: Record<AccountState, number> = {
    ready: 0,
    full: 0,
    new: 0,
    error: 0,
  };
  for (const account of accounts) counts[account.state] += 1;
  return {
    kind: "quota",
    key: providerId,
    providerId,
    provider,
    accounts,
    rows,
    single,
    ready: counts.ready,
    total: accounts.length,
    counts,
    staleAgeMs: maxAge(accounts),
  };
}

export function groupUsage(
  snapshot: UsageSnapshot | null,
  now: number,
  staleAfterMs: number = STALE_AFTER_MS,
): UsageGroups {
  const candidates: Candidate[] = [];
  let order = 0;
  for (const machine of snapshot?.machines ?? [])
    for (const entry of machine.providers)
      candidates.push({
        entry,
        machine,
        scope: entryScope(entry, machine),
        order: order++,
      });
  const merged = new Map<string, Candidate>();
  const visible: Candidate[] = [];
  for (const candidate of candidates.filter(shown)) {
    const accountKey = candidate.entry.accountKey ?? null;
    if (accountKey === null) {
      visible.push(candidate);
      continue;
    }
    const key = JSON.stringify([candidate.entry.providerId, accountKey]);
    const previous = merged.get(key);
    if (previous === undefined) {
      merged.set(key, candidate);
      visible.push(candidate);
      continue;
    }
    const winner = better(previous, candidate);
    if (winner !== previous) {
      const index = visible.indexOf(previous);
      visible[index] = { ...winner, order: previous.order };
      merged.set(key, visible[index]!);
    }
  }
  visible.sort(
    (a, b) =>
      Number(a.scope !== "shared") - Number(b.scope !== "shared") ||
      a.order - b.order,
  );
  const byProvider = new Map<
    string,
    { provider: UsageProvider; accounts: GroupedAccount[]; first: number }
  >();
  for (const [position, candidate] of visible.entries()) {
    const account = groupedAccount(candidate, now, staleAfterMs);
    const group = byProvider.get(candidate.entry.providerId);
    if (group) group.accounts.push(account);
    else
      byProvider.set(candidate.entry.providerId, {
        provider: candidate.entry,
        accounts: [account],
        first: position,
      });
  }
  const quota: QuotaSection[] = [];
  const keyFailures: QuotaSection[] = [];
  const budget: BudgetSection["accounts"] = [];
  const groups = [...byProvider.entries()].sort(
    (a, b) => a[1].first - b[1].first,
  );
  for (const [providerId, group] of groups) {
    const windows = group.accounts.flatMap((account) => account.windows);
    if (
      windows.length === 0 &&
      group.accounts.every(
        (account) =>
          account.state === "error" &&
          account.scope === "shared" &&
          account.accountKey === null,
      )
    ) {
      keyFailures.push(
        quotaSection(providerId, group.provider, group.accounts),
      );
      continue;
    }
    if (windows.length > 0 && windows.every((window) => window.cost !== null))
      for (const account of group.accounts)
        budget.push({ ...account, provider: group.provider });
    else quota.push(quotaSection(providerId, group.provider, group.accounts));
  }
  const sections: UsageSection[] = [...quota];
  if (budget.length > 0)
    sections.push({
      kind: "budget",
      key: "api-keys",
      accounts: budget,
      staleAgeMs: maxAge(budget),
    });
  sections.push(...keyFailures);
  const everyAccount = sections.flatMap((section) => section.accounts);
  const staleShared = maxAge(
    everyAccount.filter((account) => account.scope === "shared"),
  );
  const staleAny = maxAge(everyAccount);
  return {
    sections,
    sourceErrors: (snapshot?.machines ?? []).flatMap((machine) =>
      machine.error !== null && machine.providers.length === 0
        ? [
            {
              id: machine.id,
              label: machine.displayName,
              message: machine.error,
            },
          ]
        : [],
    ),
    staleAgeMs: staleShared ?? staleAny,
    staleScope:
      staleShared !== null ? "shared" : staleAny !== null ? "host" : null,
  };
}

export function budgetWindow(account: GroupedAccount): GroupedWindow | null {
  let best: GroupedWindow | null = null;
  for (const window of account.windows)
    if (
      window.cost !== null &&
      (best === null || window.usedPercent > best.usedPercent)
    )
      best = window;
  return best;
}
