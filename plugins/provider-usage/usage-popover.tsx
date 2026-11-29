import type { ReactNode } from "react";
import { experimental_ProviderIcon as ProviderIcon } from "@get-bb/plugin-sdk/app";
import { Icon } from "@/components/ui/icon";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { tileTip, type TipLines } from "./usage-copy.js";
import { formatUntil, formatUsdCents } from "./usage-format.js";
import { inferredKind, type GroupedWindow } from "./usage-groups.js";
import { ringTone, type RingTone, type UsageTile } from "./usage-tiles.js";

const TOOLTIP_DELAY_MS = 300;
const BIG = { size: 54, stroke: 5 };
const SMALL = { size: 22, stroke: 2.5 };
const PACE_STROKE = 1.6;
const PACE_GAP = 2.6;

const TONE_STROKE: Record<RingTone, string> = {
  neutral: "text-sidebar-foreground/85",
  warn: "text-warning",
  crit: "text-destructive",
};

const TONE_TEXT: Record<RingTone, string> = {
  neutral: "text-sidebar-foreground",
  warn: "text-warning",
  crit: "text-destructive",
};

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

function Ring({
  size,
  stroke,
  percent,
  tone,
  pace = null,
  dashed = false,
  children,
}: {
  size: number;
  stroke: number;
  percent: number;
  tone: RingTone;
  pace?: number | null;
  dashed?: boolean;
  children: ReactNode;
}) {
  const half = size / 2;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const length = (circumference * Math.max(0, Math.min(100, percent))) / 100;
  const paceRadius = radius - stroke / 2 - PACE_GAP;
  const paceCircumference = 2 * Math.PI * paceRadius;
  return (
    <span
      className="relative block shrink-0"
      style={{ width: size, height: size }}
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        aria-hidden="true"
        className="block overflow-visible"
      >
        {dashed ? (
          <circle
            cx={half}
            cy={half}
            r={radius}
            fill="none"
            stroke="currentColor"
            strokeWidth={1.2}
            strokeDasharray="2 3"
            className="text-muted-foreground/60"
          />
        ) : (
          <circle
            cx={half}
            cy={half}
            r={radius}
            fill="none"
            stroke="currentColor"
            strokeWidth={stroke}
            className="text-sidebar-border"
          />
        )}
        {!dashed && length > 0 ? (
          <circle
            data-ring-arc=""
            cx={half}
            cy={half}
            r={radius}
            fill="none"
            stroke="currentColor"
            strokeWidth={stroke}
            strokeLinecap={percent >= 100 ? "butt" : "round"}
            strokeDasharray={`${length.toFixed(2)} ${circumference.toFixed(2)}`}
            transform={`rotate(-90 ${half} ${half})`}
            className={TONE_STROKE[tone]}
          />
        ) : null}
        {pace !== null && pace > 0 ? (
          <circle
            data-pace-arc={pace.toFixed(3)}
            cx={half}
            cy={half}
            r={paceRadius}
            fill="none"
            stroke="currentColor"
            strokeWidth={PACE_STROKE}
            strokeLinecap="round"
            strokeDasharray={`${(paceCircumference * pace).toFixed(2)} ${paceCircumference.toFixed(2)}`}
            transform={`rotate(-90 ${half} ${half})`}
            className="text-muted-foreground"
          />
        ) : null}
      </svg>
      <span className="absolute inset-0 flex flex-col items-center justify-center font-semibold leading-none tabular-nums tracking-tight">
        {children}
      </span>
    </span>
  );
}

function percentText(window: GroupedWindow, stale: boolean): string {
  return `${stale ? "~" : ""}${Math.round(window.usedPercent)}%`;
}

function wholeUsd(cents: number): string {
  return cents >= 1_000
    ? formatUsdCents(Math.floor(cents / 100) * 100, false)
    : formatUsdCents(cents, false);
}

function BottomLine({
  tone = "muted",
  reset = false,
  text,
}: {
  tone?: "muted" | "crit";
  reset?: boolean;
  text: string;
}) {
  return (
    <span
      className={cn(
        "flex h-4 w-full min-w-0 items-center justify-center gap-0.5 whitespace-nowrap text-[0.65625rem] tabular-nums tracking-tight",
        tone === "crit" ? "text-destructive" : "text-muted-foreground",
      )}
    >
      {reset ? (
        <Icon
          name="RotateCcw"
          aria-hidden="true"
          className="size-2.5 shrink-0"
        />
      ) : null}
      <span className="min-w-0 truncate">{text}</span>
    </span>
  );
}

function QuotaBody({
  tile,
  now,
}: {
  tile: Extract<UsageTile, { kind: "quota" }>;
  now: number;
}) {
  const { big, small, account } = tile;
  const tone = ringTone(big.usedPercent, big.full);
  const until = formatUntil(big.resetsAt, now);
  const back = tile.full ? formatUntil(tile.backAt, now) : null;
  return (
    <>
      <span className="flex h-[3.625rem] items-end justify-center gap-1">
        <Ring
          size={BIG.size}
          stroke={BIG.stroke}
          percent={big.usedPercent}
          tone={tone}
          pace={tile.pace}
        >
          <span
            data-ring-big=""
            className={cn(
              big.full ? "text-xs" : "text-[0.84375rem]",
              account.stale ? "text-muted-foreground" : TONE_TEXT[tone],
            )}
          >
            {percentText(big, account.stale)}
          </span>
          {inferredKind(big) === "weekly" ? null : (
            <span className="mt-0.5 text-[0.5625rem] font-medium text-muted-foreground">
              {big.short}
            </span>
          )}
        </Ring>
        {small === null ? null : (
          <Ring
            size={SMALL.size}
            stroke={SMALL.stroke}
            percent={small.usedPercent}
            tone={ringTone(small.usedPercent, small.full)}
          >
            <span
              data-ring-small=""
              className={cn(
                "text-[0.45rem] tracking-tighter",
                account.stale
                  ? "text-muted-foreground"
                  : TONE_TEXT[ringTone(small.usedPercent, small.full)],
              )}
            >
              {percentText(small, account.stale)}
            </span>
          </Ring>
        )}
      </span>
      {tile.full ? (
        <BottomLine
          tone="crit"
          text={back === null ? "full" : `back in ${back}`}
        />
      ) : (
        <BottomLine
          reset={until !== null}
          text={until === null ? "—" : until === "now" ? "reset due" : until}
        />
      )}
    </>
  );
}

function BudgetBody({
  tile,
}: {
  tile: Extract<UsageTile, { kind: "budget" }>;
}) {
  const { budget, today, account } = tile;
  const tone = ringTone(tile.usedPercent, tile.full);
  const left = Math.max(
    0,
    budget.cost.limitUsdCents - budget.cost.usedUsdCents,
  );
  return (
    <>
      <span className="flex h-[3.625rem] items-end justify-center">
        <Ring
          size={BIG.size}
          stroke={BIG.stroke}
          percent={tile.usedPercent}
          tone={tone}
        >
          <span
            data-ring-big=""
            className={cn(
              "text-xs",
              account.stale ? "text-muted-foreground" : TONE_TEXT[tone],
            )}
          >
            {account.stale ? "~" : ""}
            {wholeUsd(left)}
          </span>
          <span className="text-[0.59375rem] font-medium text-muted-foreground">
            left
          </span>
        </Ring>
      </span>
      <BottomLine
        text={
          today === null
            ? `of ${formatUsdCents(budget.cost.limitUsdCents, false)}`
            : `today ${formatUsdCents(today.cost.usedUsdCents, true)}`
        }
      />
    </>
  );
}

function ProblemBody({
  tile,
}: {
  tile: Extract<UsageTile, { kind: "problem" }>;
}) {
  return (
    <>
      <span className="flex h-[3.625rem] items-end justify-center">
        <Ring
          size={BIG.size}
          stroke={BIG.stroke}
          percent={0}
          tone="neutral"
          dashed
        >
          <span className="text-base text-warning">!</span>
        </Ring>
      </span>
      <span className="flex h-4 max-w-full items-center justify-center">
        <span className="flex min-w-0 items-center gap-0.5 truncate rounded bg-warning/15 px-1.5 text-[0.65625rem] font-medium leading-4 text-warning">
          <Icon
            name="AlertTriangle"
            aria-hidden="true"
            className="size-2.5 shrink-0"
          />
          <span className="truncate">{tile.action}</span>
        </span>
      </span>
    </>
  );
}

function EmptyBody({ tile }: { tile: Extract<UsageTile, { kind: "empty" }> }) {
  return (
    <>
      <span className="flex h-[3.625rem] items-end justify-center">
        <Ring
          size={BIG.size}
          stroke={BIG.stroke}
          percent={0}
          tone="neutral"
          dashed
        >
          <span className="text-base text-muted-foreground">–</span>
        </Ring>
      </span>
      <BottomLine
        text={tile.reason === "new" ? "no reading yet" : "no limits"}
      />
    </>
  );
}

export function tileName(label: string): string {
  const at = label.indexOf("@");
  return at > 0 ? label.slice(0, at) : label;
}

function Tile({ tile, now }: { tile: UsageTile; now: number }) {
  const { account, provider } = tile;
  const lines = tileTip(tile, now);
  const full = (tile.kind === "quota" || tile.kind === "budget") && tile.full;
  return (
    <Tip lines={lines}>
      <div
        role="listitem"
        tabIndex={0}
        aria-label={tipLabel(lines)}
        data-usage-tile={tile.kind}
        data-usage-tile-full={full ? "" : undefined}
        className={cn(
          "flex min-w-0 flex-col items-center gap-1 rounded-lg px-0.5 py-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring",
          full ? "bg-destructive/10" : "bg-sidebar-accent/70",
        )}
      >
        <span className="flex h-4 max-w-full min-w-0 items-center justify-center gap-1">
          <ProviderIcon
            providerKind="agent"
            provider={{ ...provider, id: provider.providerId }}
            fallback="Bot"
            className="size-3 shrink-0 text-muted-foreground"
          />
          <span className="truncate font-semibold text-sidebar-foreground">
            {tileName(account.label)}
          </span>
          {account.planLabel === null ? null : (
            <span className="shrink-0 rounded-sm bg-sidebar-border/70 px-1 py-0.5 text-[0.5625rem] font-medium leading-none text-muted-foreground">
              {account.planLabel}
            </span>
          )}
        </span>
        {tile.kind === "quota" ? (
          <QuotaBody tile={tile} now={now} />
        ) : tile.kind === "budget" ? (
          <BudgetBody tile={tile} />
        ) : tile.kind === "problem" ? (
          <ProblemBody tile={tile} />
        ) : (
          <EmptyBody tile={tile} />
        )}
      </div>
    </Tip>
  );
}

function Legend() {
  return (
    <div
      aria-hidden="true"
      className="flex items-center justify-center gap-2.5 pt-2 text-[0.625rem] text-muted-foreground"
    >
      <span className="flex items-center gap-1">
        <i className="block size-3 rounded-full border-2 border-sidebar-border" />
        7d
      </span>
      <span className="flex items-center gap-1">
        <i className="block size-[0.5625rem] rounded-full border-[1.5px] border-sidebar-border" />
        5h
      </span>
      <span className="flex items-center gap-1">
        <i className="block h-0.5 w-3 rounded-full bg-muted-foreground" />
        even pace
      </span>
    </div>
  );
}

export function UsageTiles({
  tiles,
  now,
}: {
  tiles: UsageTile[];
  now: number;
}) {
  if (tiles.length === 0) return null;
  return (
    <div className="py-1.5 text-2xs">
      <div
        role="list"
        aria-label="Accounts"
        className="grid grid-cols-3 gap-1.5"
      >
        {tiles.map((tile) => (
          <Tile key={tile.key} tile={tile} now={now} />
        ))}
      </div>
      <Legend />
    </div>
  );
}
