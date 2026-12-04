// @vitest-environment jsdom

import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ContextRow, ContextRowAction } from "./context-row";

function actionOf(kind: "reveal" | "primary") {
  const view = render(
    <ContextRow
      as="div"
      title="Review: acp-kira bridge fix"
      age="just now"
      action={
        <ContextRowAction variant={kind === "primary" ? "primary" : undefined}>
          Open ↗
        </ContextRowAction>
      }
    />,
  );
  const action = view.container.querySelector(
    `[data-context-row-action="${kind}"]`,
  );
  if (action === null) throw new Error(`missing ${kind} action`);
  return { view, action };
}

afterEach(cleanup);

describe("ContextRowAction", () => {
  it("keeps the reveal action visible instead of fading it in on hover", () => {
    const { action } = actionOf("reveal");
    expect(action.className).not.toContain("opacity-0");
    expect(action.className).not.toContain("transition-opacity");
    expect(action.className).toContain("text-muted-foreground");
  });

  it("still marks the primary action with the attention tone", () => {
    const { action } = actionOf("primary");
    expect(action.className).toContain("bg-attention");
    expect(action.className).not.toContain("border-border");
  });
});
