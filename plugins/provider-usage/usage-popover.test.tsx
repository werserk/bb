// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { installTestPluginRuntime } from "@get-bb/plugin-sdk/testing/app";
import { afterEach, describe, expect, it } from "vitest";
import { groupUsage } from "./usage-groups.js";
import { UsageTiles, UsageTooltipProvider } from "./usage-popover.js";
import type { UsageProvider } from "./usage-schema.js";
import { NOW, entry, ok, pool, win } from "./usage-test-helpers.js";
import { usageTiles } from "./usage-tiles.js";

installTestPluginRuntime();
afterEach(cleanup);

function renderTiles(providers: UsageProvider[]) {
  const tiles = usageTiles(
    groupUsage({ machines: [pool(providers)] }, NOW).sections,
    NOW,
  );
  const view = render(
    <UsageTooltipProvider>
      <UsageTiles tiles={tiles} now={NOW} />
    </UsageTooltipProvider>,
  );
  return [...view.container.querySelectorAll<HTMLElement>("[data-usage-tile]")];
}

describe("usage tiles", () => {
  it("shows what is left of a daily budget and today's spend from that same window", () => {
    const [tile] = renderTiles([
      entry(
        "mw",
        "acp-mwapi",
        ok(null, [
          win("daily", 36, 20, {
            label: "Daily limit",
            cost: { usedUsdCents: 1800, limitUsdCents: 5000 },
          }),
          win("custom", 12, 400, {
            label: "Monthly limit",
            cost: { usedUsdCents: 6000, limitUsdCents: 50000 },
          }),
        ]),
        { accountLabel: "MWAPI" },
      ),
    ]);
    expect(tile?.textContent).toContain("$32left");
    expect(tile?.textContent).toContain("today $18.00");
  });

  it("marks both rings of a stale reading with ~", () => {
    const [tile] = renderTiles([
      entry(
        "a",
        "claude-code",
        ok("a@example.com", [win("five-hour", 36, 2), win("weekly", 60, 84)]),
        { observedAt: NOW - 47 * 60_000 },
      ),
    ]);
    expect(tile?.querySelector("[data-ring-big]")?.textContent).toBe("~60%");
    expect(tile?.querySelector("[data-ring-small]")?.textContent).toBe("~36%");
  });

  it("tints a tile whose five-hour ring is full and says when it is back", () => {
    const [tile] = renderTiles([
      entry(
        "a",
        "claude-code",
        ok("a@example.com", [win("five-hour", 100, 2), win("weekly", 40, 84)]),
      ),
    ]);
    expect(tile?.hasAttribute("data-usage-tile-full")).toBe(true);
    expect(tile?.textContent).toMatch(/back in 2h$/u);
    expect(tile?.querySelector("[data-ring-small]")?.className).toContain(
      "text-destructive",
    );
    expect(tile?.querySelector("[data-ring-big]")?.className).not.toContain(
      "text-destructive",
    );
  });
});
