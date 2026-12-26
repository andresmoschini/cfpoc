// Repository automation for cfpoc.
//
// This is the single entry point for the quality gate. CI invokes `npm run check` and nothing
// else, and the pre-commit hook invokes it too, so there is exactly one definition of what "green"
// means and no way for two answers to drift apart. Every step runs even after a failure and
// pass/fail is decided on exit codes alone.
//
// No dependencies: orchestrating subprocesses and propagating exit codes is what the standard
// library is for, and everything here is `node:` built-ins plus the gate's own helpers in
// `tools/lib/`. A step may be a command resolved through `PATH`, an npm-installed tool run as the
// JavaScript entry point its own package names (no shell, no `.bin` shim, so Windows paths with
// spaces cannot break the command line), or a function of this repository's own code.

import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

import { toolEntryPoint } from "./lib/npm-tool.mjs";
import { errorMessage } from "./lib/process.mjs";
import { check as eolCheck, fix as eolFix } from "./lib/eol.mjs";
import { isEntryPoint } from "./lib/entry-point.mjs";
import { check as hookCheck, fix as hookFix } from "./lib/hooks.mjs";
import { installedLockfile, nodeToolingState } from "./lib/tooling.mjs";

// The npm executable. On Windows it must be named with its extension: npm ships as a shell script
// plus `.cmd` and `.ps1` shims, and a bare `npm` is simply not found. Unlike the gate's own tools
// this one is not a Node program in this tree, so it is reached the way a shell reaches it.
const NPM = process.platform === "win32" ? "npm.cmd" : "npm";

/**
 * The three shapes a step's action can take, and a step itself. Named once here because `run`
 * switches on `kind`, and the switch can only narrow what the types say the shapes are.
 *
 * @typedef {{kind: "spawn", program: string, args: string[]}} SpawnAction
 * @typedef {{kind: "tool", packageName: string, binName: string | undefined, args: string[]}} ToolAction
 * @typedef {{kind: "here", fn: (root: string) => boolean | Promise<boolean>}} HereAction
 * @typedef {SpawnAction | ToolAction | HereAction} StepAction
 * @typedef {{name: string, action: StepAction}} Step
 */

/**
 * An external program resolved through `PATH`, run from the workspace root.
 *
 * @param {string} program Executable name.
 * @param {string[]} args Arguments passed to it.
 * @returns {{kind: "spawn", program: string, args: string[]}} The step's action.
 */
const spawnStep = (program, args) => ({ kind: "spawn", program, args });

/**
 * An npm-installed tool, run as the JavaScript entry point its own package names.
 *
 * @param {string} packageName npm package, which is also the command name.
 * @param {string[]} args Arguments passed to it.
 * @param {string} [binName] `bin` entry point to run when it differs from the package name,
 *   as `typescript` publishes `tsc` rather than an entry point under its own name.
 * @returns {{kind: "tool", packageName: string, binName: string | undefined, args: string[]}}
 *   The step's action.
 */
const toolStep = (packageName, args, binName) => ({ kind: "tool", packageName, binName, args });

/**
 * A function of this repository's own code, given the workspace root.
 *
 * @param {(root: string) => boolean | Promise<boolean>} fn What running this step does.
 * @returns {{kind: "here", fn: (root: string) => boolean | Promise<boolean>}} The step's action.
 */
const hereStep = (fn) => ({ kind: "here", fn });

/**
 * Reports whether Git would accept the tree as it stands.
 *
 * Line endings are answered from `.gitattributes`, which is what `git add` obeys, and whether a
 * hook is executable is asked of the index directly, which is the only way to know on a
 * filesystem that has no executable bit. Both run even when the first fails.
 *
 * @param {string} root Workspace root.
 * @returns {Promise<boolean>} Whether Git would accept the tree.
 */
async function gitStateIsClean(root) {
  const endings = await eolCheck(root);
  const hooks = await hookCheck(root);

  return endings && hooks;
}

/**
 * Repairs what Git would refuse at the commit: endings first because it writes files, the
 * executable bit second because it writes the index.
 *
 * @param {string} root Workspace root.
 * @returns {Promise<boolean>} Whether there was nothing left to repair.
 */
async function gitStateIsRepairable(root) {
  const endings = await eolFix(root);
  const hooks = await hookFix(root);

  return endings && hooks;
}

// Every step of the quality gate, in the order they run. Order is presentation only: all of them
// run on every invocation, so one pass reports every problem rather than only the first. A step
// passes or fails on its exit code alone.
//
// That has one known hole worth naming: `wrangler deploy --dry-run` bundles without contacting
// Cloudflare, so `build` proves the Worker compiles and its bindings resolve, and nothing about
// whether a real deploy would be accepted.
export const GATE = [
  {
    name: "git-state",
    // What Git thinks of this working tree, asked of Git rather than of the files: `git add`
    // refuses endings `.gitattributes` does not ask for, and Git will not run a hook whose index
    // mode is not `100755`. Both are refusals at the commit, so both are asked first.
    action: hereStep(gitStateIsClean)
  },
  {
    name: "prettier",
    // `--ignore-unknown` makes prettier skip file types it has no parser for instead of failing
    // on them (`.nvmrc`, say). Those files are not unchecked: the editorconfig step reads them.
    action: toolStep("prettier", ["--check", "--ignore-unknown", "."])
  },
  {
    name: "markdownlint",
    // Globs and ignores live in `.markdownlint-cli2.jsonc`, so this takes no arguments and the
    // configuration has one home. It checks structure only; prettier owns formatting.
    action: toolStep("markdownlint-cli2", [])
  },
  {
    name: "editorconfig",
    // With no file arguments it checks everything Git tracks. Its indent-size check is off in
    // `.editorconfig-checker.json` because indent width is decided by the tool that owns each
    // file; what remains is line endings, charset and the final newline.
    action: toolStep("editorconfig-checker", [])
  },
  {
    name: "cspell",
    // Everything tracked, not just Markdown and source: the Spanish comments in demo.http and the
    // SQL keywords are checked too.
    //
    // THREE GLOBS, NOT ONE, and the reason is measured rather than guessed (see
    // `scripts/probe-cspell-coverage.sh`): `**/*` skips leading-dot paths, `.*/**` covers inside
    // dot-directories, and `.*` covers dotfiles in the root. Re-run the probe after changing
    // these three globs.
    action: toolStep("cspell", ["--no-progress", "--gitignore", "--cache", "**/*", ".*/**", ".*"])
  },
  {
    name: "types",
    // `tsc --noEmit` checks the Worker and its tests under `strict`. The package is `typescript`,
    // which publishes the compiler bin as `tsc`.
    //
    // There is no linter step. See CONTRIBUTING.md, "Pending".
    action: toolStep("typescript", ["--noEmit"], "tsc")
  },
  {
    name: "test",
    action: toolStep("vitest", ["run"])
  },
  {
    name: "gate-test",
    // The tests of the gate's own shape and helpers, under Node's built-in runner. The glob is
    // spelled out rather than given as `tools`, because `--test` treats a bare directory as a
    // module to execute rather than as something to search.
    action: spawnStep(process.execPath, ["--test", "tools/**/*.test.mjs"])
  },
  {
    name: "build",
    // The bundle compiles and the bindings in wrangler.jsonc resolve, without uploading anything
    // and without credentials.
    action: toolStep("wrangler", ["deploy", "--dry-run", "--outdir", "dist"])
  }
];

// The steps of the gate that can fix what they find, in the order they must run. Order matters:
// these steps mutate what the next one reads. `git-state` runs last because every step above it
// writes, so the bytes and the index are the last thing a fixer should be deciding on.
// `cspell` has no entry: it cannot fix a spelling at all.
export const FIX = [
  {
    name: "prettier",
    action: toolStep("prettier", ["--write", "--ignore-unknown", "."])
  },
  {
    name: "markdownlint",
    action: toolStep("markdownlint-cli2", ["--fix"])
  },
  {
    name: "editorconfig",
    action: toolStep("editorconfig-checker", ["-fix"])
  },
  {
    name: "git-state",
    action: hereStep(gitStateIsRepairable)
  }
];

// Only when this file is the program; the tests import it to reach `GATE` and `FIX`. `main`'s
// answer becomes the process's exit code (`process.exitCode`, so output still flushes), because
// that is the only thing `npm run check`, the `pre-commit` hook and CI can act on.
if (isEntryPoint(process.argv[1], fileURLToPath(import.meta.url))) {
  void main().then((code) => {
    process.exitCode = code;
  });
}

/**
 * Resolves requested step names against `GATE`, returning the steps to run in canonical order and
 * the names of the steps that were skipped.
 *
 * @param {string[]} requested Step names passed on the command line (empty means all steps).
 * @returns {{selected: Step[], skipped: string[]} | {unknown: string[]}} Selected steps or the
 *   unknown names that could not be matched.
 */
export function selectGateSteps(requested) {
  if (requested.length === 0) {
    return { selected: GATE, skipped: [] };
  }

  const known = new Set(GATE.map((step) => step.name));
  const unknown = [...new Set(requested.filter((name) => !known.has(name)))];
  if (unknown.length > 0) {
    return { unknown };
  }

  const wanted = new Set(requested);
  const selected = GATE.filter((step) => wanted.has(step.name));
  const skipped = GATE.filter((step) => !wanted.has(step.name)).map((step) => step.name);
  return { selected, skipped };
}

/**
 * Whether any step in `steps` executes an npm-installed tool and therefore requires the
 * lockfile-freshness guard.
 *
 * @param {Step[]} steps Steps about to run.
 * @returns {boolean} Whether the Node tooling guard is needed.
 */
export function usesNodeTooling(steps) {
  return steps.some((step) => step.action.kind === "tool");
}

/**
 * Refuses extra CLI arguments on commands that accept none, so invocations such as `verify prettier`
 * fail loudly instead of silently running the full suite.
 *
 * @param {string} command Command name.
 * @param {string[]} extraArgs Arguments passed after `command`.
 * @returns {boolean} Whether unexpected arguments were reported.
 */
function hasUnexpectedArgs(command, extraArgs) {
  if (extraArgs.length === 0) {
    return false;
  }

  process.stderr.write(
    `gate: \`${command}\` takes no arguments (got: ${extraArgs.join(", ")})\n` +
      `Only \`check\` accepts step names. Run \`node tools/gate.mjs help\` for usage.\n`
  );
  return true;
}

/**
 * Reads the command and dispatches to it.
 *
 * @returns {Promise<number>} The process exit code.
 */
function main() {
  const args = process.argv.slice(2);
  const command = args[0];
  const extraArgs = args.slice(1);

  switch (command) {
    case "check":
      return runGate(extraArgs);
    case "fix":
      return hasUnexpectedArgs("fix", extraArgs) ? Promise.resolve(1) : runFix();
    case "verify":
      return hasUnexpectedArgs("verify", extraArgs) ? Promise.resolve(1) : runVerify();
    case "setup":
      return hasUnexpectedArgs("setup", extraArgs) ? Promise.resolve(1) : runSetup();
    case undefined:
    case "help":
    case "--help":
    case "-h":
      printUsage();
      return Promise.resolve(0);
    default:
      process.stderr.write(`gate: unknown command \`${command}\`\n\n`);
      printUsage();
      return Promise.resolve(1);
  }
}

/**
 * Runs every step of the gate (or a validated subset in canonical order) and reports which ones
 * failed.
 *
 * @param {string[]} [requestedSteps] Optional step names to run instead of the full gate.
 * @returns {Promise<number>} The process exit code.
 */
async function runGate(requestedSteps = []) {
  const selection = selectGateSteps(requestedSteps);
  if ("unknown" in selection) {
    process.stderr.write(
      `gate: unknown check step(s): ${selection.unknown.join(", ")}\n` +
        `Available steps: ${GATE.map((step) => step.name).join(", ")}\n`
    );
    return 1;
  }

  const { selected, skipped } = selection;
  const root = workspaceRoot();

  if (usesNodeTooling(selected)) {
    const problem = nodeToolingState(root);
    if (problem !== undefined) {
      reportStaleTooling(problem, "Nothing was checked");
      return 1;
    }
  }

  const failed = [];

  for (const step of selected) {
    console.log(`\n--- ${step.name} ---`);
    if (!(await run(root, step))) {
      failed.push(step.name);
    }
  }

  if (failed.length === 0) {
    console.log(
      skipped.length === 0
        ? `\nall ${selected.length} checks passed`
        : `\n${selected.length} selected check(s) passed`
    );
    if (skipped.length > 0) {
      console.log(`skipped (${skipped.length}): ${skipped.join(", ")}`);
      console.log("warning: partial run — this does not replace the full `npm run check` gate");
    }
    return 0;
  }

  process.stderr.write(
    skipped.length === 0
      ? `\n${failed.length} of ${selected.length} checks failed: ${failed.join(", ")}\n`
      : `\n${failed.length} of ${selected.length} selected check(s) failed: ${failed.join(", ")}\n`
  );
  if (skipped.length > 0) {
    process.stderr.write(
      `skipped (${skipped.length}): ${skipped.join(", ")}\n` +
        "warning: partial run — this does not replace the full `npm run check` gate\n"
    );
  }
  return 1;
}

/**
 * Runs every step in `FIX`, in order, and reports which ones still have something left to fix by
 * hand. Run `npm run check` afterward to see the full picture, including `cspell`, which this
 * command does not touch.
 *
 * @returns {Promise<number>} The process exit code.
 */
async function runFix() {
  const root = workspaceRoot();

  const problem = nodeToolingState(root);
  if (problem !== undefined) {
    reportStaleTooling(problem, "Nothing was fixed");
    return 1;
  }

  const remaining = [];

  for (const step of FIX) {
    console.log(`\n--- ${step.name} ---`);
    if (!(await run(root, step))) {
      remaining.push(step.name);
    }
  }

  if (remaining.length === 0) {
    console.log(`\nall ${FIX.length} fixers ran clean`);
    return 0;
  }

  process.stderr.write(
    `\n${remaining.length} of ${FIX.length} fixers still have something to fix by hand: ` +
      `${remaining.join(", ")}\n`
  );
  return 1;
}

/**
 * Runs `fix` followed by `check`, propagating a non-zero exit code if either fails.
 *
 * Short-circuits before running either phase only when the Node tooling is missing or stale, so
 * the operator does not see the same stale-tooling banner twice. Otherwise `check` still runs
 * after a failing fixer (for example, an unfixable error) so one pass reports every problem across
 * the gate.
 *
 * @param {() => Promise<number>} [fixFn] Fix runner (overridable in tests).
 * @param {() => Promise<number>} [checkFn] Check runner (overridable in tests).
 * @param {() => string | undefined} [toolingStateFn] Tooling guard (overridable in tests).
 * @returns {Promise<number>} The process exit code.
 */
export async function runVerify(
  fixFn = runFix,
  checkFn = runGate,
  toolingStateFn = () => nodeToolingState(workspaceRoot())
) {
  const problem = toolingStateFn();
  if (problem !== undefined) {
    reportStaleTooling(problem, "Nothing was verified");
    return 1;
  }

  const fixCode = await fixFn();
  const checkCode = await checkFn();
  return checkCode !== 0 ? checkCode : fixCode;
}

/**
 * Runs one step from the workspace root, returning whether it succeeded.
 *
 * @param {string} root Workspace root.
 * @param {Step} step The step to run.
 * @returns {Promise<boolean>} Whether it succeeded.
 */
async function run(root, step) {
  switch (step.action.kind) {
    case "spawn":
      return spawnAndReport(root, step.action.program, step.action.args, false);

    case "tool":
      return spawnAndReport(
        root,
        toolEntryPoint(root, step.action.packageName, step.action.binName),
        step.action.args,
        true
      );

    case "here":
      return step.action.fn(root);

    default:
      throw new Error(`gate: step \`${step.name}\` has an action \`run\` cannot execute`);
  }
}

/**
 * Runs a child process to completion with its output attached, reporting a failure to start.
 *
 * @param {string} root Workspace root.
 * @param {string} program Executable path or name.
 * @param {string[]} args Arguments passed to it.
 * @param {boolean} isNode Whether `program` is a JavaScript file to hand to this process's Node.
 * @returns {Promise<boolean>} Whether it exited successfully.
 */
function spawnAndReport(root, program, args, isNode) {
  return new Promise((resolve) => {
    const [executable, argv] = isNode ? [process.execPath, [program, ...args]] : [program, args];

    // `npm` is the one program here that is a Windows shim rather than a Node script, and a shim
    // cannot be spawned without a shell. The only arguments ever passed to it are `ci`, which
    // holds no space, so the command line a shell builds is the intended one. Every other step
    // runs a Node script directly and never sees a shell at all.
    const useShell = process.platform === "win32" && !isNode && program === NPM;

    const child = spawn(executable, argv, { cwd: root, stdio: "inherit", shell: useShell });

    child.on("error", (error) => {
      process.stderr.write(`gate: could not run \`${program}\`: ${error.message}\n`);
      resolve(false);
    });

    child.on("close", (code) => resolve(code === 0));
  });
}

/**
 * Explains that the Node tooling is not usable, and what to do about it.
 *
 * @param {string} problem What is wrong with the installed tooling.
 * @param {string} consequence What was skipped as a result.
 */
function reportStaleTooling(problem, consequence) {
  process.stderr.write(`${problem}\n\n    Run \`npm run setup\` and try again.\n\n`);
  process.stderr.write(
    `${consequence}. Running only some of the steps would print a passing summary for half a gate, ` +
      `which is worse than refusing to start.\n`
  );
}

/**
 * Installs the Node tooling exactly as `package-lock.json` describes it.
 *
 * @returns {Promise<number>} The process exit code.
 */
async function runSetup() {
  const root = workspaceRoot();

  console.log("--- setup ---");
  if (!(await spawnAndReport(root, NPM, ["ci"], false))) {
    process.stderr.write(
      `\ngate: \`${NPM} ci\` failed. If it was not found at all, install Node first; the version ` +
        `this project expects is in .nvmrc.\n`
    );
    return 1;
  }

  // Record which lockfile this tree was installed from. `npm run check` compares against this
  // copy by content rather than by timestamp, so the answer survives a checkout or a rebase.
  const target = installedLockfile(root);
  try {
    fs.copyFileSync(path.join(root, "package-lock.json"), target);
  } catch (error) {
    process.stderr.write(
      `\ngate: the tooling installed, but recording the lockfile failed: ${errorMessage(error)}\n` +
        `The gate will keep asking for setup until this succeeds.\n`
    );
    return 1;
  }

  console.log("\nNode tooling installed");
  return 0;
}

/**
 * The repository root, derived from this file's own location rather than from the current
 * directory, so every step runs against the same paths no matter where it was invoked from.
 *
 * @returns {string} Absolute path to the repository root.
 */
function workspaceRoot() {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
}

/** Prints what this program can be asked to do. */
function printUsage() {
  console.log("Repository automation for cfpoc.");
  console.log();
  console.log("Usage: node tools/gate.mjs <command>");
  console.log();
  console.log("Commands:");
  console.log("  setup            Install the Node tooling the gate needs, from package-lock.json");
  console.log("  fix              Run every step of the gate that can fix what it finds");
  console.log("  check [step...]  Run every quality gate step (or only the named steps)");
  console.log("  verify           Run `fix` followed by `check` (local/agent shortcut)");
  console.log("  help             Show this message");
  console.log();
  console.log(`Steps: ${GATE.map((step) => step.name).join(", ")}`);
  console.log();
  console.log("Every command above is also an npm script: `npm run setup`, `npm run fix`,");
  console.log("`npm run check`, `npm run verify`.");
}
