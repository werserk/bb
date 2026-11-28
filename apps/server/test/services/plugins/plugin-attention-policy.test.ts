import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  getThreadAttentionPolicy,
  resetThreadAttentionPolicies,
} from "../../../src/services/threads/thread-attention-policy.js";
import {
  type TestAppHarness,
  withTestHarness,
} from "../../helpers/test-app.js";

async function writePlugin(
  dir: string,
  name: string,
  serverSource: string,
): Promise<string> {
  const rootDir = join(dir, name);
  await mkdir(rootDir, { recursive: true });
  await writeFile(
    join(rootDir, "package.json"),
    JSON.stringify({
      name,
      version: "0.1.0",
      bb: {
        name: "Attention fixture",
        description: "Attention policy fixture.",
        branding: { icon: "Zap" },
        server: "./server.ts",
      },
    }),
  );
  await writeFile(join(rootDir, "server.ts"), serverSource);
  return rootDir;
}

async function withPluginHarness(
  run: (harness: TestAppHarness, workDir: string) => Promise<void>,
): Promise<void> {
  const workDir = await mkdtemp(join(tmpdir(), "bb-plugin-attention-test-"));
  try {
    await withTestHarness((harness) => run(harness, workDir));
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

afterEach(() => resetThreadAttentionPolicies());

describe("bb.experimental_threads.setAttentionPolicy (server)", () => {
  it("applies a policy when set and drops it when the plugin is disabled", async () => {
    await withPluginHarness(async (harness, workDir) => {
      const rootDir = await writePlugin(
        workDir,
        "bb-plugin-attention",
        `export default function plugin(bb: any) {
          bb.experimental_threads.setAttentionPolicy("thr_a", { backgroundTurns: "silent" });
          bb.experimental_threads.setAttentionPolicy("thr_b", { backgroundTurns: "silent" });
          bb.experimental_threads.setAttentionPolicy("thr_b", null);
        }`,
      );
      const entry = await harness.pluginService.installPath(rootDir);
      expect(entry.status).toBe("running");
      expect(getThreadAttentionPolicy("thr_a")).toEqual({
        backgroundTurns: "silent",
      });
      expect(getThreadAttentionPolicy("thr_b")).toBeNull();
      await harness.pluginService.setEnabled("attention", false);
      expect(getThreadAttentionPolicy("thr_a")).toBeNull();
    });
  });

  it("rejects an invalid policy and fails the plugin load", async () => {
    await withPluginHarness(async (harness, workDir) => {
      const rootDir = await writePlugin(
        workDir,
        "bb-plugin-bad-attention",
        `export default function plugin(bb: any) {
          bb.experimental_threads.setAttentionPolicy("thr_a", { backgroundTurns: "loud" });
        }`,
      );
      const entry = await harness.pluginService.installPath(rootDir);
      expect(entry.status).toBe("error");
      expect(entry.statusDetail).toContain("setAttentionPolicy");
      expect(getThreadAttentionPolicy("thr_a")).toBeNull();
    });
  });
});

describe("bb.experimental_threads.experimental_childNoticeCapabilities (server)", () => {
  it("reports the native child notice capability to plugins", async () => {
    await withPluginHarness(async (harness, workDir) => {
      const rootDir = await writePlugin(
        workDir,
        "bb-plugin-notice-capability",
        `export default function plugin(bb: any) {
          const caps = bb.experimental_threads.experimental_childNoticeCapabilities();
          if (caps?.childNotices?.version === 1) {
            bb.experimental_threads.setAttentionPolicy("thr_notice_cap", { backgroundTurns: "silent" });
          }
        }`,
      );
      const entry = await harness.pluginService.installPath(rootDir);
      expect(entry.status).toBe("running");
      expect(getThreadAttentionPolicy("thr_notice_cap")).toEqual({
        backgroundTurns: "silent",
      });
    });
  });
});

describe("bb.experimental_threads.experimental_serviceTurnCapabilities (server)", () => {
  /** The plugin reader rule: rely on final replies only for a known version. */
  function finalRepliesShown(caps: {
    serviceTurns: { version: 1; finalReply?: { version: number } };
  }): boolean {
    return caps.serviceTurns.finalReply?.version === 1;
  }

  it("reports final replies to plugins and over HTTP", async () => {
    await withPluginHarness(async (harness, workDir) => {
      const rootDir = await writePlugin(
        workDir,
        "bb-plugin-final-reply-capability",
        `export default function plugin(bb: any) {
          const caps = bb.experimental_threads.experimental_serviceTurnCapabilities();
          const shown = caps?.serviceTurns?.version === 1 && caps.serviceTurns.finalReply?.version === 1;
          bb.experimental_threads.setAttentionPolicy(
            shown ? "thr_final_reply" : "thr_explicit_post",
            { backgroundTurns: "silent" },
          );
        }`,
      );
      const entry = await harness.pluginService.installPath(rootDir);
      expect(entry.status).toBe("running");
      expect(getThreadAttentionPolicy("thr_final_reply")).toEqual({
        backgroundTurns: "silent",
      });
      expect(getThreadAttentionPolicy("thr_explicit_post")).toBeNull();
      const response = await harness.app.request(
        "/api/v1/capabilities/service-turns",
      );
      expect(await response.json()).toEqual({
        serviceTurns: { version: 1, finalReply: { version: 1 } },
      });
    });
  });

  it("reads a missing or unknown final-reply version as hidden replies", () => {
    expect(finalRepliesShown({ serviceTurns: { version: 1 } })).toBe(false);
    expect(
      finalRepliesShown({
        serviceTurns: { version: 1, finalReply: { version: 2 } },
      }),
    ).toBe(false);
    expect(
      finalRepliesShown({
        serviceTurns: { version: 1, finalReply: { version: 1 } },
      }),
    ).toBe(true);
  });
});
