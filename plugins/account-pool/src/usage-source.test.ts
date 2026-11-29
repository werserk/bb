import { describe, expect, it } from "vitest";
import {
  usageAccounts,
  usagePlan,
  usageReading,
  usageWindowLabel,
} from "./usage-source.js";

describe("usage presentation labels", () => {
  it("names known windows consistently and retains other durations", () => {
    expect(usageWindowLabel(10_080, "primary")).toBe("Weekly limit");
    expect(usageWindowLabel(300, "secondary")).toBe("Five-hour limit");
    expect(usageWindowLabel(1_440, "primary")).toBe("Daily limit");
    expect(usageWindowLabel(2_880, "primary")).toBe("2 day limit");
    expect(usageWindowLabel(null, "Custom limit")).toBe("Custom limit");
  });
  it("names Claude plans after the Max and Ultra rename", () => {
    expect(
      usagePlan({
        subscriptionType: "max",
        rateLimitTier: "default_claude_max_20x",
      }),
    ).toEqual({ id: "ultra", label: "Ultra" });
    expect(
      usagePlan({
        subscriptionType: "max",
        rateLimitTier: "default_claude_max_5x",
      }),
    ).toEqual({ id: "max", label: "Max" });
    expect(usagePlan({ subscriptionType: "max", rateLimitTier: null })).toEqual(
      { id: "max", label: "Max" },
    );
    expect(usagePlan({ subscriptionType: "pro", rateLimitTier: null })).toEqual(
      { id: "pro", label: "Pro" },
    );
    expect(
      usagePlan({ subscriptionType: null, rateLimitTier: null }),
    ).toBeNull();
  });
});

describe("usage reading", () => {
  const unobserved: Parameters<typeof usageReading>[0] = {
    limitWindows: [],
    familyWeekly: {
      fable: null,
      sonnet: null,
      opus: null,
      haiku: null,
      other: null,
    },
    subscriptionType: "max",
    rateLimitTier: "default_claude_max_5x",
    email: "a@example.com",
    error: null,
  };
  it("reports an account without a first reading as ok with no windows", () => {
    expect(usageReading(unobserved)).toEqual({
      status: "ok",
      plan: { id: "max", multiplier: null },
      accountEmail: "a@example.com",
      planLabel: "Max",
      windows: [],
    });
  });
  it("keeps a failed collection an error", () => {
    expect(
      usageReading({ ...unobserved, error: "upstream 500" }),
    ).toMatchObject({
      status: "error",
      message:
        "Usage could not be collected for this account. Try refreshing usage.",
    });
  });
  it("maps observed windows", () => {
    expect(
      usageReading({
        ...unobserved,
        limitWindows: [
          {
            slot: "primary",
            windowMinutes: 300,
            utilization: 0.42,
            resetAt: Date.parse("2026-11-29T20:00:00Z"),
            status: null,
            observedAt: 1,
            source: "usage",
          },
        ],
      }),
    ).toMatchObject({
      status: "ok",
      windows: [
        {
          kind: "five-hour",
          id: "primary",
          label: "Five-hour limit",
          usedPercent: 42,
          resetsAt: "2026-11-29T20:00:00.000Z",
          model: null,
          cost: null,
        },
      ],
    });
  });
});

describe("usage accounts", () => {
  it("lists only enabled subscription accounts", () => {
    expect(
      usageAccounts([
        { id: "a", kind: "oauth" as const, enabled: true },
        { id: "b", kind: "oauth" as const, enabled: false },
        { id: "c", kind: "api-key" as const, enabled: true },
      ]).map((account) => account.id),
    ).toEqual(["a"]);
  });
});
