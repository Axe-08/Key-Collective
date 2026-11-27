import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = resolve(__dirname, "../../..");
const WP_SH = resolve(ROOT, "scripts/wp.sh");

function cleanWpEnv(overrides: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, WP_BASE: "base" };
  delete env.WP_PROGRESS_FILE;
  delete env.WP_RED_LOG;
  return { ...env, ...overrides };
}

function initTempGitRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "wp-g1-test-"));
  execFileSync("git", ["init", "-b", "base"], { cwd: dir });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: dir });
  execFileSync("git", ["config", "user.name", "Test"], { cwd: dir });
  mkdirSync(join(dir, "docs"), { recursive: true });
  writeFileSync(
    join(dir, "docs/PROGRESS.md"),
    "### WP-G.1\n- [ ] T-G.1.1 First task\n- [ ] T-G.1.2 Second task\n"
  );
  execFileSync("git", ["add", "."], { cwd: dir });
  execFileSync("git", ["commit", "-m", "initial"], { cwd: dir });
  execFileSync("git", ["switch", "-c", "wp/WP-G.1"], { cwd: dir });
  return dir;
}

describe("WP-G.1 guardrails", () => {
  it("T-G.1.1: wp.sh selftest passes and forbid() includes all required rules", () => {
    const out = execFileSync("bash", [WP_SH, "selftest"], {
      cwd: ROOT,
      encoding: "utf8",
    });
    expect(out).toContain("selftest ok");

    const script = readFileSync(WP_SH, "utf8");
    expect(script).toContain("swallowed error: log it or rethrow");
    expect(script).toContain("swallowed promise rejection");
    expect(script).toContain("type suppression");
    expect(script).toContain("skipped test");
  });

  it("T-G.1.2: enforces one commit per task, all tasks ticked, and T-[0-9A-Z]+.[0-9]+.[0-9]+ ids", () => {
    const dir = initTempGitRepo();
    try {
      const env = { ...process.env, WP_BASE: "base" };

      // 1. Fails when tasks are unticked
      expect(() =>
        execFileSync("bash", [WP_SH, "verify-tasks", "WP-G.1"], {
          cwd: dir,
          env,
          encoding: "utf8",
        })
      ).toThrow();

      // Tick both tasks, but commit both in a single multi-task commit subject -> must fail
      writeFileSync(
        join(dir, "docs/PROGRESS.md"),
        "### WP-G.1\n- [x] T-G.1.1 First task\n- [x] T-G.1.2 Second task\n"
      );
      execFileSync("git", ["commit", "-am", "chore(WP-G.1): both T-G.1.1 and T-G.1.2"], {
        cwd: dir,
      });
      expect(() =>
        execFileSync("bash", [WP_SH, "verify-tasks", "WP-G.1"], {
          cwd: dir,
          env,
          encoding: "utf8",
        })
      ).toThrow(/more than one task id/);

      // Reset and commit only T-G.1.1 -> must fail because T-G.1.2 is missing from commits
      execFileSync("git", ["reset", "--hard", "base"], { cwd: dir });
      writeFileSync(
        join(dir, "docs/PROGRESS.md"),
        "### WP-G.1\n- [x] T-G.1.1 First task\n- [x] T-G.1.2 Second task\n"
      );
      execFileSync("git", ["commit", "-am", "chore(WP-G.1): first (T-G.1.1)"], { cwd: dir });
      expect(() =>
        execFileSync("bash", [WP_SH, "verify-tasks", "WP-G.1"], {
          cwd: dir,
          env,
          encoding: "utf8",
        })
      ).toThrow(/T-G\.1\.2/);

      // Add second commit for T-G.1.2 -> must pass
      writeFileSync(join(dir, "docs/note.txt"), "done\n");
      execFileSync("git", ["add", "."], { cwd: dir });
      execFileSync("git", ["commit", "-m", "chore(WP-G.1): second (T-G.1.2)"], { cwd: dir });
      const ok = execFileSync("bash", [WP_SH, "verify-tasks", "WP-G.1"], {
        cwd: dir,
        env,
        encoding: "utf8",
      });
      expect(ok).toContain("tasks ok");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("T-G.1.3: requires .wp/red.log entry for feat/fix tasks and exempts chore/docs/refactor/test", () => {
    const gitignore = readFileSync(resolve(ROOT, ".gitignore"), "utf8");
    expect(gitignore).toContain(".wp/");

    const dir = initTempGitRepo();
    try {
      const env = { ...process.env, WP_BASE: "base" };
      writeFileSync(
        join(dir, "docs/PROGRESS.md"),
        "### WP-G.1\n- [x] T-G.1.1 Feat task\n- [x] T-G.1.2 Chore task\n"
      );
      execFileSync("git", ["commit", "-am", "feat(WP-G.1): new feature (T-G.1.1)"], { cwd: dir });
      writeFileSync(join(dir, "docs/note.txt"), "chore\n");
      execFileSync("git", ["add", "."], { cwd: dir });
      execFileSync("git", ["commit", "-m", "chore(WP-G.1): chore work (T-G.1.2)"], { cwd: dir });

      // Must fail because T-G.1.1 is feat(...) and has no .wp/red.log entry
      expect(() =>
        execFileSync("bash", [WP_SH, "verify-tasks", "WP-G.1"], {
          cwd: dir,
          env,
          encoding: "utf8",
        })
      ).toThrow(/red\.log.*T-G\.1\.1/);

      // Record red.log entry for T-G.1.1 (T-G.1.2 is chore and exempt)
      mkdirSync(join(dir, ".wp"), { recursive: true });
      writeFileSync(join(dir, ".wp/red.log"), "T-G.1.1 abc1234 test/foo.test.ts\n");

      const ok = execFileSync("bash", [WP_SH, "verify-tasks", "WP-G.1"], {
        cwd: dir,
        env,
        encoding: "utf8",
      });
      expect(ok).toContain("tasks ok");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("T-G.1.4: tsconfig.json includes ops/**/* and passes typecheck", () => {
    const tsconfig = JSON.parse(
      readFileSync(resolve(ROOT, "tsconfig.json"), "utf8")
    ) as { include?: string[] };
    expect(tsconfig.include).toContain("ops/**/*");

    execFileSync("npm", ["run", "-s", "typecheck"], {
      cwd: ROOT,
      encoding: "utf8",
    });
  });

  it("T-G.1.5: check-baselines.mjs passes on repo and fails when any count exceeds baselines.json", () => {
    const pkg = JSON.parse(
      readFileSync(resolve(ROOT, "package.json"), "utf8")
    ) as { scripts?: Record<string, string> };
    expect(pkg.scripts?.["gate:fast"]).toContain("node scripts/check-baselines.mjs");

    const scriptPath = resolve(ROOT, "scripts/check-baselines.mjs");
    const out = execFileSync("node", [scriptPath], {
      cwd: ROOT,
      encoding: "utf8",
    });
    expect(out).toContain("baselines ok");

    const dir = mkdtempSync(join(tmpdir(), "wp-g1-baselines-"));
    try {
      mkdirSync(join(dir, "scripts"), { recursive: true });
      mkdirSync(join(dir, "src"), { recursive: true });
      writeFileSync(
        join(dir, "scripts/baselines.json"),
        JSON.stringify({ swallows: 0, voidErr: 0, catchSwallow: 0, console: 0, tsSuppressions: 0 })
      );
      writeFileSync(
        join(dir, "src/bad.ts"),
        ["try {} catch (err) { void", " err; }"].join("") + "\n"
      );
      expect(() =>
        execFileSync("node", [scriptPath, "--root", dir], {
          cwd: ROOT,
          encoding: "utf8",
        })
      ).toThrow(/exceeded baseline/i);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("T-M0.3.1 (progress): WP_PROGRESS_FILE overrides progress file while preserving default fallback", () => {
    const dir = initTempGitRepo();
    try {
      const env = cleanWpEnv();
      execFileSync("git", ["switch", "-c", "wp/M0-C", "base"], { cwd: dir });

      mkdirSync(join(dir, "docs/plans/v4_5"), { recursive: true });
      writeFileSync(
        join(dir, "docs/plans/v4_5/M0_plan.md"),
        [
          "## 3. Checklist",
          "### M0-C (`wp/M0-C` — Tooling)",
          "- [x] T-M0.3.1 Add tests",
          "- [x] T-M0.3.2 Update wp.sh",
          "## 4. Exit Gate",
          "",
        ].join("\n")
      );
      execFileSync("git", ["add", "."], { cwd: dir });
      execFileSync("git", ["commit", "-m", "test(M0-C): first (T-M0.3.1)"], { cwd: dir });
      writeFileSync(join(dir, "docs/note.txt"), "done\n");
      execFileSync("git", ["add", "."], { cwd: dir });
      execFileSync("git", ["commit", "-m", "chore(M0-C): second (T-M0.3.2)"], { cwd: dir });

      // Without override, docs/PROGRESS.md has only WP-G.1 so M0-C fails
      expect(() =>
        execFileSync("bash", [WP_SH, "verify-tasks", "M0-C"], {
          cwd: dir,
          env,
          encoding: "utf8",
        })
      ).toThrow(/### M0-C not found/);

      // With WP_PROGRESS_FILE override, verify-tasks reads the explicit plan file
      const overridden = execFileSync("bash", [WP_SH, "verify-tasks", "M0-C"], {
        cwd: dir,
        env: cleanWpEnv({ WP_PROGRESS_FILE: "docs/plans/v4_5/M0_plan.md" }),
        encoding: "utf8",
      });
      expect(overridden).toContain("tasks ok");

      // Also works when default docs/PROGRESS.md does not exist at all
      rmSync(join(dir, "docs/PROGRESS.md"));
      const withoutDefault = execFileSync("bash", [WP_SH, "verify-tasks", "M0-C"], {
        cwd: dir,
        env: cleanWpEnv({ WP_PROGRESS_FILE: "docs/plans/v4_5/M0_plan.md" }),
        encoding: "utf8",
      });
      expect(withoutDefault).toContain("tasks ok");

      // Default fallback when WP_PROGRESS_FILE is unset: docs/PROGRESS.md -> docs/research/PROGRESS_PHASE3_PHASEF.md
      mkdirSync(join(dir, "docs/research"), { recursive: true });
      writeFileSync(
        join(dir, "docs/research/PROGRESS_PHASE3_PHASEF.md"),
        "### M0-C\n- [x] T-M0.3.1 Add tests\n- [x] T-M0.3.2 Update wp.sh\n"
      );
      const fallback = execFileSync("bash", [WP_SH, "verify-tasks", "M0-C"], {
        cwd: dir,
        env,
        encoding: "utf8",
      });
      expect(fallback).toContain("tasks ok");

      // Explicit nonexistent WP_PROGRESS_FILE must fail instead of falling back silently
      expect(() =>
        execFileSync("bash", [WP_SH, "verify-tasks", "M0-C"], {
          cwd: dir,
          env: cleanWpEnv({ WP_PROGRESS_FILE: "docs/plans/does_not_exist.md" }),
          encoding: "utf8",
        })
      ).toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("T-M0.3.1 (red log): WP_RED_LOG overrides red and verify-tasks log path across worktrees while preserving .wp/red.log default", () => {
    const dir = initTempGitRepo();
    const wtRoot = mkdtempSync(join(tmpdir(), "wp-g1-wt-"));
    const fakeBin = mkdtempSync(join(tmpdir(), "wp-g1-bin-"));
    const wtDir = join(wtRoot, "share wt");
    try {
      const npxPath = join(fakeBin, "npx");
      writeFileSync(npxPath, '#!/usr/bin/env bash\nexit "${FAKE_NPX_EXIT:-1}"\n');
      chmodSync(npxPath, 0o755);

      execFileSync("git", ["worktree", "add", "-b", "wp/M0-C", wtDir, "base"], { cwd: dir });
      mkdirSync(join(wtDir, "docs/plans"), { recursive: true });
      writeFileSync(
        join(wtDir, "docs/plans/m0.md"),
        "### M0-C\n- [x] T-M0.3.1 Feature with red check\n"
      );
      execFileSync("git", ["add", "."], { cwd: wtDir });
      execFileSync("git", ["commit", "-m", "feat(M0-C): feature work (T-M0.3.1)"], {
        cwd: wtDir,
      });

      const commonDir = resolve(
        wtDir,
        execFileSync("git", ["rev-parse", "--git-common-dir"], {
          cwd: wtDir,
          encoding: "utf8",
        }).trim()
      );
      const sharedRedLog = join(commonDir, "nested", "wp_red.log");
      const baseEnv = cleanWpEnv({
        WP_PROGRESS_FILE: "docs/plans/m0.md",
        PATH: `${fakeBin}:${process.env.PATH ?? ""}`,
      });

      // Even if local .wp/red.log exists, WP_RED_LOG override must check the shared log instead
      mkdirSync(join(wtDir, ".wp"), { recursive: true });
      writeFileSync(join(wtDir, ".wp/red.log"), "T-M0.3.1 deadbeef test/other.test.ts\n");
      expect(() =>
        execFileSync("bash", [WP_SH, "verify-tasks", "M0-C"], {
          cwd: wtDir,
          env: { ...baseEnv, WP_RED_LOG: sharedRedLog },
          encoding: "utf8",
        })
      ).toThrow(/T-M0\.3\.1/);

      // Running red when tests already pass (exit 0) must fail and not write WP_RED_LOG
      let passErrOutput = "";
      try {
        execFileSync("bash", [WP_SH, "red", "T-M0.3.1", "test/unit/sample.test.ts"], {
          cwd: wtDir,
          env: { ...baseEnv, WP_RED_LOG: sharedRedLog, FAKE_NPX_EXIT: "0" },
          encoding: "utf8",
        });
      } catch (err) {
        const execErr = err as { stdout?: string; stderr?: string };
        passErrOutput = `${execErr.stdout ?? ""}${execErr.stderr ?? ""}`;
      }
      expect(passErrOutput).toContain("RED CHECK FAILED");
      expect(existsSync(sharedRedLog)).toBe(false);

      // Running red when tests fail (exit 1) creates parent dir and logs to WP_RED_LOG
      const redOut = execFileSync(
        "bash",
        [WP_SH, "red", "T-M0.3.1", "test/unit/sample.test.ts"],
        {
          cwd: wtDir,
          env: { ...baseEnv, WP_RED_LOG: sharedRedLog, FAKE_NPX_EXIT: "1" },
          encoding: "utf8",
        }
      );
      expect(redOut).toContain("red check ok");
      expect(existsSync(sharedRedLog)).toBe(true);
      const headSha = execFileSync("git", ["rev-parse", "HEAD"], {
        cwd: wtDir,
        encoding: "utf8",
      }).trim();
      expect(readFileSync(sharedRedLog, "utf8")).toContain(
        `T-M0.3.1 ${headSha} test/unit/sample.test.ts`
      );

      // verify-tasks passes with WP_RED_LOG pointing to the shared log
      const okOverride = execFileSync("bash", [WP_SH, "verify-tasks", "M0-C"], {
        cwd: wtDir,
        env: { ...baseEnv, WP_RED_LOG: sharedRedLog },
        encoding: "utf8",
      });
      expect(okOverride).toContain("tasks ok");

      // Supports paths containing spaces (e.g. repo root with spaces)
      const spacedRedLog = join(wtRoot, "Key Collective", ".git", "wp_red.log");
      execFileSync("bash", [WP_SH, "red", "T-M0.3.1", "test/unit/spaced.test.ts"], {
        cwd: wtDir,
        env: { ...baseEnv, WP_RED_LOG: spacedRedLog, FAKE_NPX_EXIT: "1" },
        encoding: "utf8",
      });
      const okSpaced = execFileSync("bash", [WP_SH, "verify-tasks", "M0-C"], {
        cwd: wtDir,
        env: { ...baseEnv, WP_RED_LOG: spacedRedLog },
        encoding: "utf8",
      });
      expect(okSpaced).toContain("tasks ok");

      // Preserves default .wp/red.log behavior when WP_RED_LOG is unset
      execFileSync("bash", [WP_SH, "red", "T-M0.3.1", "test/unit/default.test.ts"], {
        cwd: dir,
        env: { ...baseEnv, FAKE_NPX_EXIT: "1" },
        encoding: "utf8",
      });
      const defaultLog = join(dir, ".wp/red.log");
      expect(existsSync(defaultLog)).toBe(true);
      expect(readFileSync(defaultLog, "utf8")).toContain("T-M0.3.1 ");
    } finally {
      rmSync(wtRoot, { recursive: true, force: true });
      rmSync(fakeBin, { recursive: true, force: true });
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
