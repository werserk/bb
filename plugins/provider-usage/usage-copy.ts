import {
  formatClock,
  formatDuration,
  formatUntil,
  formatUsdCents,
} from "./usage-format.js";
import type {
  CompositeRow,
  CompositeSlot,
  GroupedAccount,
  GroupedWindow,
  QuotaSection,
} from "./usage-groups.js";

export type TipLines = [string, ...string[]];

export function sentence(text: string): string {
  return /[.!?…]$/u.test(text.trim()) ? text.trim() : `${text.trim()}.`;
}

function accountTitle(account: GroupedAccount): string {
  return account.planLabel === null
    ? account.label
    : `${account.label} · ${account.planLabel}`;
}

function percent(value: number): string {
  return `${Math.round(value)}%`;
}

function at(iso: string | null, now: number): string {
  const until = formatUntil(iso, now);
  const clock = formatClock(iso, now);
  const when = until === "now" ? "now" : `in ${until}`;
  return clock === null ? when : `${when} (${clock})`;
}

function resetDue(iso: string | null, now: number): boolean {
  return iso !== null && Date.parse(iso) <= now;
}

export function staleLine(account: GroupedAccount, now: number): string | null {
  if (!account.stale || account.ageMs === null) return null;
  const clock =
    account.observedAt === null
      ? null
      : formatClock(new Date(account.observedAt).toISOString(), now);
  return `Snapshot ${formatDuration(account.ageMs)} old${clock === null ? "" : ` (${clock.replace(/^today /u, "")})`}. May have changed.`;
}

function failureLine(account: GroupedAccount): string | null {
  return account.state !== "error" && account.message !== null
    ? `Last refresh failed: ${account.message}`
    : null;
}

export function windowResetLine(window: GroupedWindow, now: number): string {
  if (resetDue(window.resetsAt, now))
    return "Reset due. Waiting for a fresh reading.";
  if (window.full)
    return window.resetsAt === null
      ? "Full. Return time not reported."
      : `Full. Back ${at(window.resetsAt, now)}`;
  if (window.resetsAt === null)
    return window.usedPercent === 0
      ? "Window not started: no reset pending."
      : "Reset time not reported.";
  return `Resets ${at(window.resetsAt, now)}`;
}

function windowName(window: GroupedWindow): string {
  return window.model === null
    ? window.short
    : `${window.short} · ${window.model.charAt(0).toUpperCase()}${window.model.slice(1)}`;
}

export function slotTip(
  slot: CompositeSlot,
  rowShort: string,
  now: number,
): TipLines {
  const { account, window } = slot;
  const lines: TipLines = [accountTitle(account)];
  if (window === null) {
    lines.push(`${rowShort} window`);
    lines.push(
      slot.reason === "new"
        ? "No reading yet: the account was just added."
        : slot.reason === "error"
          ? `Unavailable: ${sentence(account.message ?? "usage could not be read")}`
          : "Not reported by the provider.",
    );
  } else {
    lines.push(
      `${windowName(window)} window · ${percent(window.usedPercent)} used`,
    );
    lines.push(windowResetLine(window, now));
  }
  for (const line of [failureLine(account), staleLine(account, now)])
    if (line !== null) lines.push(line);
  return lines;
}

export function resetTip(row: CompositeRow, now: number): TipLines {
  const count = `${row.open} of ${row.total} accounts open on ${row.short}`;
  if (row.nextBack !== null) {
    const window = row.nextBack.window!;
    return [
      `Next back: ${row.nextBack.account.label}`,
      `${row.short} window full. Back ${at(window.resetsAt, now)}`,
      count,
    ];
  }
  if (row.nearestReset !== null) {
    const window = row.nearestReset.window!;
    return [
      `Nearest reset: ${row.nearestReset.account.label}`,
      `${row.short} window · resets ${at(window.resetsAt, now)}`,
      count,
    ];
  }
  return [`${row.short} window`, "No reset pending.", count];
}

function fullDetail(account: GroupedAccount, now: number): string {
  const window = account.windows.find(
    (item) =>
      item.full &&
      item.model === null &&
      item.cost === null &&
      item.resetsAt === account.backAt,
  );
  if (window === undefined || account.backAt === null)
    return `${account.label} (return time not reported)`;
  const clock = formatClock(account.backAt, now);
  return `${account.label} (${window.short} back in ${formatUntil(account.backAt, now)}${clock === null ? "" : `, ${clock}`})`;
}

export function countTip(section: QuotaSection, now: number): TipLines {
  const name = section.provider.displayName;
  const by = (state: GroupedAccount["state"]) =>
    section.accounts.filter((account) => account.state === state);
  const lines: TipLines = [
    `${name}: ${section.ready} of ${section.total} ready`,
  ];
  const ready = by("ready");
  const full = by("full");
  const fresh = by("new");
  const error = by("error");
  if (ready.length > 0)
    lines.push(`Ready: ${ready.map((account) => account.label).join(", ")}`);
  if (full.length > 0)
    lines.push(
      `Full: ${full.map((account) => fullDetail(account, now)).join("; ")}`,
    );
  if (fresh.length > 0)
    lines.push(
      `New, no reading yet: ${fresh.map((account) => account.label).join(", ")}`,
    );
  if (error.length > 0)
    lines.push(
      `Unavailable: ${error.map((account) => `${account.label} (${account.message ?? "unknown"})`).join(", ")}`,
    );
  const stale = section.accounts.find((account) => account.stale);
  const line = stale === undefined ? null : staleLine(stale, now);
  if (line !== null) lines.push(line);
  return lines;
}

export function staleMarkerTip(account: GroupedAccount, now: number): TipLines {
  return [
    "Stale snapshot",
    staleLine(account, now) ?? "May have changed.",
    "Reload to fetch it again.",
  ];
}

export function budgetText(window: GroupedWindow): string {
  return window.cost === null
    ? percent(window.usedPercent)
    : `${formatUsdCents(window.cost.usedUsdCents, false)} of ${formatUsdCents(window.cost.limitUsdCents, false)}`;
}

export function budgetTip(
  account: GroupedAccount,
  window: GroupedWindow,
  now: number,
): TipLines {
  const lines: TipLines = [account.label];
  lines.push(
    window.cost === null
      ? `${window.label} · ${percent(window.usedPercent)} used`
      : `${window.label.replace(/ · stale$/u, "")} · ${formatUsdCents(window.cost.usedUsdCents, true)} of ${formatUsdCents(window.cost.limitUsdCents, false)} (${percent(window.usedPercent)})`,
  );
  lines.push(
    window.resetsAt === null
      ? "No reset reported."
      : windowResetLine(window, now),
  );
  for (const line of [failureLine(account), staleLine(account, now)])
    if (line !== null) lines.push(line);
  return lines;
}

export function budgetErrorTip(account: GroupedAccount): TipLines {
  return account.state === "new"
    ? [
        account.label,
        "No reading yet.",
        "The budget appears after the first refresh.",
      ]
    : [
        account.label,
        "Budget unavailable",
        sentence(account.message ?? "The source reported an error"),
        "Fix it in the source plugin’s settings.",
      ];
}
