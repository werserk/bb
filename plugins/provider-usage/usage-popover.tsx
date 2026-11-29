import { useState, type ReactNode } from "react";
import { experimental_ProviderIcon as ProviderIcon } from "@get-bb/plugin-sdk/app";
import { Icon } from "@/components/ui/icon";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import {
  budgetErrorTip,
  budgetText,
  budgetTip,
  countTip,
  resetTip,
  sentence,
  slotTip,
  staleMarkerTip,
  windowResetLine,
  type TipLines,
} from "./usage-copy.js";
import { formatDuration, formatUntil } from "./usage-format.js";
import {
  budgetWindow,
  type BudgetSection,
  type CompositeRow,
  type CompositeSlot,
  type GroupedAccount,
  type GroupedWindow,
  type QuotaSection,
  type UsageSection,
} from "./usage-groups.js";

const TOOLTIP_DELAY_MS = 300;
const FOCUS_RING =
  "rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring";
const STALE_FILL =
  "repeating-linear-gradient(135deg, var(--muted-foreground) 0 3px, transparent 3px 6px)";

export function UsageTooltipProvider({ children }: { children: ReactNode }) {
  return (
    <TooltipProvider delayDuration={TOOLTIP_DELAY_MS}>
      {children}
    </TooltipProvider>
  );
}

function Tip({ lines, children }: { lines: TipLines; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent
        side="top"
        className="whitespace-pre-line"
        onEscapeKeyDown={(event) => event.stopPropagation()}
      >
        <div className="font-medium">{lines[0]}</div>
        {lines.slice(1).map((line, index) => (
          <div key={index} className="opacity-80">
            {line}
          </div>
        ))}
      </TooltipContent>
    </Tooltip>
  );
}

function tipLabel(lines: TipLines): string {
  return lines.map((line) => line.replace(/[.:]$/u, "")).join(". ");
}

function fillClass(usedPercent: number): string {
  return usedPercent >= 80 ? "bg-warning" : "bg-sidebar-foreground/85";
}

function Slot({
  slot,
  rowShort,
  now,
  className,
}: {
  slot: CompositeSlot;
  rowShort: string;
  now: number;
  className?: string;
}) {
  const lines = slotTip(slot, rowShort, now);
  const stale = slot.account.stale && slot.kind !== "nodata";
  const used = slot.window?.usedPercent ?? 0;
  return (
    <Tip lines={lines}>
      <span
        tabIndex={0}
        role="img"
        aria-label={tipLabel(lines)}
        data-slot-kind={slot.kind}
        data-slot-stale={stale ? "" : undefined}
        className={cn(
          "relative block min-w-1 flex-1 overflow-hidden",
          FOCUS_RING,
          slot.kind === "nodata"
            ? "border border-dashed border-muted-foreground/50"
            : slot.kind === "full"
              ? stale
                ? "bg-muted-foreground/40"
                : "bg-destructive"
              : "bg-sidebar-border",
          "hover:outline hover:outline-1 hover:outline-offset-1 hover:outline-muted-foreground/60",
          className,
        )}
      >
        {slot.kind === "open" ? (
          <span
            className={cn(
              "absolute inset-y-0 left-0",
              stale ? undefined : fillClass(used),
            )}
            style={{
              width: `${Math.max(used > 0 ? 4 : 0, Math.min(100, used))}%`,
              background: stale ? STALE_FILL : undefined,
            }}
          />
        ) : slot.kind === "full" && stale ? (
          <span
            className="absolute inset-0"
            style={{ background: STALE_FILL }}
          />
        ) : null}
      </span>
    </Tip>
  );
}

function ClockIcon() {
  return <Icon name="Clock" aria-hidden="true" className="size-2.5 shrink-0" />;
}

function RowRight({
  row,
  section,
  now,
}: {
  row: CompositeRow;
  section: QuotaSection;
  now: number;
}) {
  const tilde = row.stale ? "~" : "";
  if (section.single) {
    const slot = row.slots[0]!;
    const window = slot.window;
    const lines = slotTip(slot, row.short, now);
    const full = slot.kind === "full";
    const until = formatUntil(window?.resetsAt ?? null, now);
    return (
      <Tip lines={lines}>
        <span
          tabIndex={0}
          aria-label={tipLabel(lines)}
          className={cn(
            "flex items-center justify-end gap-1.5 whitespace-nowrap tabular-nums",
            FOCUS_RING,
          )}
        >
          <b
            className={cn(
              "font-semibold",
              full ? "text-destructive" : row.stale && "text-muted-foreground",
            )}
          >
            {window === null
              ? "—"
              : `${tilde}${Math.round(window.usedPercent)}%`}
          </b>
          {until === null ? null : (
            <span
              className={cn(
                "flex items-center gap-0.5",
                full ? "text-destructive" : "text-muted-foreground",
              )}
            >
              {full ? <ClockIcon /> : null}
              {tilde}
              {until}
            </span>
          )}
        </span>
      </Tip>
    );
  }
  const back = row.nextBack;
  const reset = back ?? row.nearestReset;
  const until = formatUntil(reset?.window?.resetsAt ?? null, now);
  const lines = resetTip(row, now);
  return (
    <Tip lines={lines}>
      <span
        tabIndex={0}
        aria-label={tipLabel(lines)}
        className={cn(
          "flex items-center justify-end gap-1.5 whitespace-nowrap tabular-nums",
          FOCUS_RING,
        )}
      >
        <b
          className={cn(
            "font-semibold",
            row.stale ? "text-muted-foreground" : "text-sidebar-foreground",
          )}
        >
          {row.open}/{row.total}
        </b>
        <span
          className={cn(
            "flex items-center gap-0.5",
            back !== null && !row.stale
              ? "text-destructive"
              : "text-muted-foreground",
          )}
        >
          {back !== null ? <ClockIcon /> : null}
          {until === null ? "—" : `${tilde}${until}`}
        </span>
      </span>
    </Tip>
  );
}

function WindowRow({
  row,
  section,
  now,
}: {
  row: CompositeRow;
  section: QuotaSection;
  now: number;
}) {
  return (
    <div
      data-usage-row={row.short}
      className="grid h-5 grid-cols-[1.75rem_minmax(0,1fr)_5.25rem] items-center gap-2"
    >
      <span
        className={cn(
          "truncate",
          row.stale ? "text-subtle-foreground" : "text-muted-foreground",
        )}
        title={row.label}
      >
        {row.short}
      </span>
      <span className={cn("flex gap-0.5", section.single ? "h-1.5" : "h-2")}>
        {row.slots.map((slot) => (
          <Slot
            key={slot.account.id}
            slot={slot}
            rowShort={row.short}
            now={now}
          />
        ))}
      </span>
      <RowRight row={row} section={section} now={now} />
    </div>
  );
}

function MiniWindow({
  account,
  window,
  now,
}: {
  account: GroupedAccount;
  window: GroupedWindow | null;
  now: number;
}) {
  if (window === null)
    return <span className="text-right text-subtle-foreground">—</span>;
  const slot: CompositeSlot = {
    account,
    window,
    kind: window.full ? "full" : "open",
    reason: null,
  };
  if (window.full) {
    const lines = slotTip(slot, window.short, now);
    return (
      <Tip lines={lines}>
        <span
          tabIndex={0}
          aria-label={tipLabel(lines)}
          className={cn(
            "flex items-center justify-end gap-0.5 whitespace-nowrap font-semibold tabular-nums text-destructive",
            FOCUS_RING,
          )}
        >
          <ClockIcon />
          {formatUntil(window.resetsAt, now) ?? "full"}
        </span>
      </Tip>
    );
  }
  return (
    <span className="flex items-center gap-1.5">
      <span className="flex h-1.5 w-8 shrink-0">
        <Slot slot={slot} rowShort={window.short} now={now} />
      </span>
      <span className="w-7 text-right tabular-nums text-muted-foreground">
        {account.stale ? "~" : ""}
        {Math.round(window.usedPercent)}%
      </span>
    </span>
  );
}

function ModelWindows({
  account,
  now,
}: {
  account: GroupedAccount;
  now: number;
}) {
  const windows = account.windows.filter(
    (window) => window.model !== null && window.cost === null,
  );
  if (windows.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-x-2 pl-2 text-subtle-foreground">
      {windows.map((window) => {
        const slot: CompositeSlot = {
          account,
          window,
          kind: window.full ? "full" : "open",
          reason: null,
        };
        const lines = slotTip(slot, window.short, now);
        const model = window.model!;
        return (
          <Tip key={window.key} lines={lines}>
            <span
              tabIndex={0}
              aria-label={tipLabel(lines)}
              className={cn(
                "tabular-nums",
                FOCUS_RING,
                window.full && "font-semibold text-destructive",
              )}
            >
              {window.short} · {model.charAt(0).toUpperCase() + model.slice(1)}{" "}
              {window.full
                ? `back in ${formatUntil(window.resetsAt, now) ?? "?"}`
                : `${Math.round(window.usedPercent)}%`}
            </span>
          </Tip>
        );
      })}
    </div>
  );
}

function SpendLines({
  account,
  now,
}: {
  account: GroupedAccount;
  now: number;
}) {
  return account.windows
    .filter((window) => window.cost !== null)
    .map((window) => (
      <BudgetLine
        key={window.key}
        account={account}
        window={window}
        label={window.short}
        now={now}
      />
    ));
}

function PlanChip({ plan }: { plan: string | null }) {
  if (plan === null) return null;
  return (
    <span className="shrink-0 rounded-sm bg-sidebar-border/60 px-1 py-0.5 text-[0.5625rem] leading-none text-muted-foreground">
      {plan}
    </span>
  );
}

function AccountRows({ section, now }: { section: QuotaSection; now: number }) {
  const columns = section.single ? [] : section.rows.slice(0, 2);
  const grid =
    columns.length === 2
      ? "grid-cols-[minmax(0,1fr)_3.75rem_3.75rem]"
      : columns.length === 1
        ? "grid-cols-[minmax(0,1fr)_3.75rem]"
        : "grid-cols-[minmax(0,1fr)]";
  return (
    <div
      role="list"
      aria-label={`${section.provider.displayName} accounts`}
      className="mt-1.5 border-t border-dashed border-sidebar-border pt-1"
    >
      {columns.length > 0 ? (
        <div
          aria-hidden="true"
          className={cn(
            "grid h-4 items-center gap-1.5 text-subtle-foreground",
            grid,
          )}
        >
          <span />
          {columns.map((row) => (
            <span key={row.key} className="pl-1">
              {row.short}
            </span>
          ))}
        </div>
      ) : null}
      {section.accounts.map((account) => (
        <div key={account.id} role="listitem" className="py-0.5">
          <div
            className={cn(
              "grid min-h-5 items-center gap-1.5",
              account.state === "new" || account.state === "error"
                ? "grid-cols-[minmax(0,1fr)]"
                : grid,
            )}
          >
            <span className="flex min-w-0 items-center gap-1.5">
              <span
                title={account.label}
                className={cn(
                  "truncate font-medium",
                  account.state === "full"
                    ? "text-muted-foreground"
                    : "text-sidebar-foreground",
                )}
              >
                {account.label}
              </span>
              <PlanChip plan={account.planLabel} />
              {account.state === "new" ? (
                <span className="truncate italic text-subtle-foreground">
                  no data yet
                </span>
              ) : account.state === "error" ? (
                <span className="flex min-w-0 items-center gap-1 text-warning">
                  <Icon
                    name="AlertTriangle"
                    aria-hidden="true"
                    className="size-3 shrink-0"
                  />
                  <span className="truncate">{account.message}</span>
                </span>
              ) : null}
            </span>
            {account.state === "new" || account.state === "error"
              ? null
              : columns.map((row) => (
                  <MiniWindow
                    key={row.key}
                    account={account}
                    window={
                      row.slots.find((slot) => slot.account.id === account.id)
                        ?.window ?? null
                    }
                    now={now}
                  />
                ))}
          </div>
          <ModelWindows account={account} now={now} />
          {section.single ? null : (
            <div className="pl-2">
              <SpendLines account={account} now={now} />
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function SectionHeader({
  icon,
  name,
  staleAccount,
  count,
  expanded,
  onToggle,
  now,
}: {
  icon: ReactNode;
  name: string;
  staleAccount: GroupedAccount | null;
  count: ReactNode;
  expanded: boolean;
  onToggle: () => void;
  now: number;
}) {
  return (
    <div className="mb-0.5 flex h-5 min-w-0 items-center gap-1.5">
      <button
        type="button"
        tabIndex={-1}
        aria-hidden="true"
        className="flex min-w-0 items-center gap-1.5 font-semibold text-sidebar-foreground"
        onClick={onToggle}
      >
        {icon}
        <span className="truncate">{name}</span>
      </button>
      {staleAccount !== null && staleAccount.ageMs !== null ? (
        <Tip lines={staleMarkerTip(staleAccount, now)}>
          <span
            tabIndex={0}
            aria-label={tipLabel(staleMarkerTip(staleAccount, now))}
            className={cn(
              "flex shrink-0 items-center gap-0.5 text-[0.625rem] text-warning",
              FOCUS_RING,
            )}
          >
            <Icon
              name="AlertTriangle"
              aria-hidden="true"
              className="size-2.5"
            />
            {formatDuration(staleAccount.ageMs)}
          </span>
        </Tip>
      ) : null}
      <span className="flex-1" />
      {count}
      <button
        type="button"
        aria-expanded={expanded}
        aria-label={`${expanded ? "Hide" : "Show"} ${name} accounts`}
        className={cn(
          "flex size-5 shrink-0 items-center justify-center text-muted-foreground hover:text-sidebar-foreground",
          FOCUS_RING,
        )}
        onClick={onToggle}
      >
        <Icon
          name={expanded ? "ChevronDown" : "ChevronRight"}
          aria-hidden="true"
          className="size-3.5"
        />
      </button>
    </div>
  );
}

function oldestStale(accounts: GroupedAccount[]): GroupedAccount | null {
  let oldest: GroupedAccount | null = null;
  for (const account of accounts)
    if (
      account.stale &&
      (oldest === null || (account.ageMs ?? 0) > (oldest.ageMs ?? 0))
    )
      oldest = account;
  return oldest;
}

function QuotaSectionView({
  section,
  expanded,
  onToggle,
  now,
}: {
  section: QuotaSection;
  expanded: boolean;
  onToggle: () => void;
  now: number;
}) {
  const name = section.provider.displayName;
  const countLines = countTip(section, now);
  const count = section.single ? null : (
    <Tip lines={countLines}>
      <span
        tabIndex={0}
        aria-label={tipLabel(countLines)}
        className={cn(
          "shrink-0 whitespace-nowrap",
          section.ready === 0
            ? "font-semibold text-destructive"
            : "text-muted-foreground",
          FOCUS_RING,
        )}
      >
        {section.ready} of {section.total} ready
        {section.counts.new > 0 ? (
          <span className="text-subtle-foreground">
            {" "}
            · {section.counts.new} new
          </span>
        ) : null}
        {section.counts.error > 0 ? (
          <span className="text-warning">
            {" "}
            · {section.counts.error} unavailable
          </span>
        ) : null}
      </span>
    </Tip>
  );
  return (
    <section
      aria-label={name}
      data-usage-section={section.providerId}
      className="border-t border-sidebar-border py-2 first:border-t-0"
    >
      <SectionHeader
        icon={
          <ProviderIcon
            providerKind="agent"
            provider={{ ...section.provider, id: section.providerId }}
            fallback="Bot"
            className="size-3.5 shrink-0"
          />
        }
        name={name}
        staleAccount={oldestStale(section.accounts)}
        count={count}
        expanded={expanded}
        onToggle={onToggle}
        now={now}
      />
      {section.rows.map((row) => (
        <WindowRow key={row.key} row={row} section={section} now={now} />
      ))}
      {section.single ? (
        <SpendLines account={section.accounts[0]!} now={now} />
      ) : null}
      {section.rows.length === 0 && !expanded
        ? section.accounts.map((account) => (
            <AccountStatusLine
              key={account.id}
              account={account}
              showLabel={account.label !== name}
            />
          ))
        : null}
      {expanded ? <AccountRows section={section} now={now} /> : null}
    </section>
  );
}

function AccountStatusLine({
  account,
  showLabel,
}: {
  account: GroupedAccount;
  showLabel: boolean;
}) {
  const tone =
    account.state === "error"
      ? "warning"
      : account.state === "new"
        ? "new"
        : "plain";
  const text =
    tone === "warning"
      ? `Usage unavailable · ${account.message ?? "error"}`
      : tone === "new"
        ? "No reading yet"
        : "No usage limits reported for this plan.";
  const lines: TipLines =
    tone === "warning"
      ? [
          account.label,
          "Usage unavailable",
          sentence(account.message ?? "The source reported an error"),
        ]
      : tone === "new"
        ? [account.label, "No reading yet: the account was just added."]
        : [account.label, "No usage limits reported for this plan."];
  return (
    <div className="flex min-h-5 min-w-0 items-center gap-2">
      {showLabel ? (
        <span
          className="max-w-28 shrink-0 truncate font-medium"
          title={account.label}
        >
          {account.label}
        </span>
      ) : null}
      <Tip lines={lines}>
        <span
          tabIndex={0}
          aria-label={tipLabel(lines)}
          className={cn(
            "flex min-w-0 items-center gap-1",
            tone === "warning"
              ? "text-warning"
              : tone === "new"
                ? "italic text-subtle-foreground"
                : "text-muted-foreground",
            FOCUS_RING,
          )}
        >
          {tone === "warning" ? (
            <Icon
              name="AlertTriangle"
              aria-hidden="true"
              className="size-3 shrink-0"
            />
          ) : null}
          <span className="truncate">{text}</span>
        </span>
      </Tip>
    </div>
  );
}

function BudgetLine({
  account,
  window,
  label,
  now,
}: {
  account: GroupedAccount;
  window: GroupedWindow;
  label: string;
  now: number;
}) {
  const lines = budgetTip(account, window, now);
  const slot: CompositeSlot = {
    account,
    window,
    kind: window.full ? "full" : "open",
    reason: null,
  };
  return (
    <div className="grid min-h-5 grid-cols-[2.75rem_minmax(0,1fr)_auto] items-center gap-2">
      <span
        className="truncate font-medium text-sidebar-foreground"
        title={label}
      >
        {label}
      </span>
      <span className="flex h-1.5">
        <Slot slot={slot} rowShort={window.short} now={now} />
      </span>
      <Tip lines={lines}>
        <span
          tabIndex={0}
          aria-label={tipLabel(lines)}
          className={cn(
            "whitespace-nowrap tabular-nums text-muted-foreground",
            FOCUS_RING,
          )}
        >
          <b
            className={cn(
              "font-semibold",
              window.full ? "text-destructive" : "text-sidebar-foreground",
              account.stale && "text-muted-foreground",
            )}
          >
            {account.stale ? "~" : ""}
            {budgetText(window).split(" of ")[0]}
          </b>
          {window.cost === null
            ? ""
            : ` of ${budgetText(window).split(" of ")[1]}`}
        </span>
      </Tip>
    </div>
  );
}

function BudgetSectionView({
  section,
  expanded,
  onToggle,
  now,
}: {
  section: BudgetSection;
  expanded: boolean;
  onToggle: () => void;
  now: number;
}) {
  return (
    <section
      aria-label="API keys"
      data-usage-section="api-keys"
      className="border-t border-sidebar-border py-2 first:border-t-0"
    >
      <SectionHeader
        icon={
          <Icon name="Lock" aria-hidden="true" className="size-3.5 shrink-0" />
        }
        name="API keys"
        staleAccount={oldestStale(section.accounts)}
        count={null}
        expanded={expanded}
        onToggle={onToggle}
        now={now}
      />
      {section.accounts.map((account) => {
        const window = budgetWindow(account);
        if (window === null) {
          const lines = budgetErrorTip(account);
          return (
            <div
              key={account.id}
              className="grid min-h-5 grid-cols-[2.75rem_minmax(0,1fr)] items-center gap-2"
            >
              <span className="truncate font-medium" title={account.label}>
                {account.label}
              </span>
              <Tip lines={lines}>
                <span
                  tabIndex={0}
                  aria-label={tipLabel(lines)}
                  className={cn(
                    "flex min-w-0 items-center gap-1",
                    account.state === "new"
                      ? "italic text-subtle-foreground"
                      : "text-warning",
                    FOCUS_RING,
                  )}
                >
                  {account.state === "new" ? null : (
                    <Icon
                      name="AlertTriangle"
                      aria-hidden="true"
                      className="size-3 shrink-0"
                    />
                  )}
                  <span className="truncate">
                    {account.state === "new"
                      ? "No reading yet"
                      : `Budget unavailable · ${account.message ?? "error"}`}
                  </span>
                </span>
              </Tip>
            </div>
          );
        }
        const others = account.windows.filter(
          (item) => item.cost !== null && item !== window,
        );
        return (
          <div key={account.id}>
            <BudgetLine
              account={account}
              window={window}
              label={account.label}
              now={now}
            />
            {expanded
              ? others.map((item) => (
                  <BudgetLine
                    key={item.key}
                    account={account}
                    window={item}
                    label={item.short}
                    now={now}
                  />
                ))
              : null}
            {expanded ? (
              <div className="pl-[3.25rem] text-subtle-foreground">
                {window.short}: {windowResetLine(window, now)}
              </div>
            ) : null}
          </div>
        );
      })}
    </section>
  );
}

export function UsageSections({
  sections,
  now,
  initialExpanded = [],
}: {
  sections: UsageSection[];
  now: number;
  initialExpanded?: readonly string[];
}) {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(
    () => new Set(initialExpanded),
  );
  const toggle = (key: string) =>
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  return (
    <div className="text-2xs">
      {sections.map((section) =>
        section.kind === "quota" ? (
          <QuotaSectionView
            key={section.key}
            section={section}
            expanded={expanded.has(section.key)}
            onToggle={() => toggle(section.key)}
            now={now}
          />
        ) : (
          <BudgetSectionView
            key={section.key}
            section={section}
            expanded={expanded.has(section.key)}
            onToggle={() => toggle(section.key)}
            now={now}
          />
        ),
      )}
    </div>
  );
}
