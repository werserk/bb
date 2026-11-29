import { describe, expect, it } from "vitest";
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
} from "./usage-copy.js";
import {
  budgetWindow,
  groupUsage,
  type BudgetSection,
  type QuotaSection,
} from "./usage-groups.js";
import {
  liveSnapshot,
  sourceErrorSnapshot,
  stalePoolSnapshot,
  STORY_NOW,
} from "./usage-story-fixtures.js";

function quota(snapshot: typeof liveSnapshot, key: string): QuotaSection {
  const section = groupUsage(snapshot, STORY_NOW).sections.find(
    (item) => item.key === key,
  );
  if (section?.kind !== "quota") throw new Error(`missing ${key}`);
  return section;
}

function budget(snapshot: typeof liveSnapshot): BudgetSection {
  const section = groupUsage(snapshot, STORY_NOW).sections.find(
    (item) => item.kind === "budget",
  );
  if (section?.kind !== "budget") throw new Error("missing budget");
  return section;
}

describe("tooltip copy", () => {
  it("describes slots: open, full, new and not reported", () => {
    const claude = quota(liveSnapshot, "claude-code");
    const week = claude.rows.find((row) => row.short === "7d")!;
    const [d, c, , f] = week.slots;
    expect(slotTip(d!, "7d", STORY_NOW)).toEqual([
      "d@example.com · Max 5x",
      "7d window · 77% used",
      expect.stringMatching(/^Resets in 3d 3h \(.+\)$/u),
    ]);
    expect(slotTip(c!, "7d", STORY_NOW)).toEqual([
      "c@example.com · Pro",
      "7d window · 100% used",
      expect.stringMatching(/^Full\. Back in 12h 8m \(.+\)$/u),
    ]);
    expect(slotTip(f!, "7d", STORY_NOW)).toEqual([
      "f@example.com · Pro",
      "7d window",
      "No reading yet: the account was just added.",
    ]);
    const fiveHour = claude.rows.find((row) => row.short === "5h")!;
    expect(slotTip(fiveHour.slots[1]!, "5h", STORY_NOW)[2]).toBe(
      "Window not started: no reset pending.",
    );
    const codex = quota(liveSnapshot, "codex");
    expect(slotTip(codex.rows[0]!.slots[0]!, "5h", STORY_NOW)[2]).toBe(
      "Not reported by the provider.",
    );
  });

  it("names who the reset time belongs to and lists the provider count", () => {
    const claude = quota(liveSnapshot, "claude-code");
    const [fiveHour, week] = claude.rows;
    expect(resetTip(week!, STORY_NOW)).toEqual([
      "Next back: c@example.com",
      expect.stringMatching(/^7d window full\. Back in 12h 8m/u),
      "2 of 4 accounts open on 7d",
    ]);
    expect(resetTip(fiveHour!, STORY_NOW)[0]).toBe(
      "Nearest reset: d@example.com",
    );
    expect(countTip(claude, STORY_NOW)).toEqual([
      "Claude: 2 of 4 ready",
      "Ready: d@example.com, e@example.com",
      expect.stringMatching(
        /^Full: c@example\.com \(7d back in 12h 8m, .+\)$/u,
      ),
      "New, no reading yet: f@example.com",
    ]);
  });

  it("adds the snapshot age to stale pooled accounts", () => {
    const claude = quota(stalePoolSnapshot, "claude-code");
    const slot = claude.rows[1]!.slots[0]!;
    expect(slotTip(slot, "7d", STORY_NOW).at(-1)).toMatch(
      /^Snapshot 47m old \(.+\)\. May have changed\.$/u,
    );
    expect(staleMarkerTip(slot.account, STORY_NOW)[0]).toBe("Stale snapshot");
  });

  it("shows a budget amount or its honest error", () => {
    const keys = budget(liveSnapshot);
    const account = keys.accounts[0]!;
    const window = budgetWindow(account)!;
    expect(budgetText(window)).toBe("$18 of $50");
    expect(budgetTip(account, window, STORY_NOW).slice(0, 2)).toEqual([
      "MWAPI",
      "Daily spend · $18.00 of $50 (36%)",
    ]);
    const failing = groupUsage(sourceErrorSnapshot, STORY_NOW).sections.find(
      (section) => section.key === "acp-mwapi",
    )!;
    expect(budgetErrorTip(failing.accounts[0]!)).toEqual([
      "MWAPI",
      "Budget unavailable",
      "key command failed.",
      "Fix it in the source plugin’s settings.",
    ]);
  });

  it("ends source messages with exactly one period", () => {
    expect(sentence("key command failed")).toBe("key command failed.");
    expect(sentence("Usage resources could not be listed.")).toBe(
      "Usage resources could not be listed.",
    );
    const section = quota(sourceErrorSnapshot, "claude-code");
    const failing = section.rows[0]!.slots.find(
      (slot) => slot.account.id === "pool-x",
    )!;
    const lines = slotTip(failing, "5h", STORY_NOW);
    expect(lines.at(-1)).toBe(
      "Unavailable: Usage could not be collected for this account. Try refreshing usage.",
    );
    expect(lines.join("\n")).not.toContain("..");
  });

  it("says a passed reset is due instead of back in now", () => {
    const window = {
      key: "weekly",
      short: "7d",
      label: "Weekly limit",
      kind: "weekly" as const,
      model: null,
      usedPercent: 100,
      resetsAt: new Date(STORY_NOW - 600_000).toISOString(),
      cost: null,
      full: false,
    };
    expect(windowResetLine(window, STORY_NOW)).toBe(
      "Reset due. Waiting for a fresh reading.",
    );
  });
});
