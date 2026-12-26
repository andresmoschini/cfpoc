// The tests for the gate's own shape, which is the thing CI trusts to mean what it says.
//
// Nothing here runs a slow step. What it checks are the properties CONTRIBUTING.md asks every
// change to `GATE` and `FIX` to keep, read back out of the arrays rather than remembered: a
// repeated step name reports twice under one heading, a fixer for a step that no longer exists
// runs a command nobody checks the answer to, and a test file the glob cannot reach is a file
// whose tests never ran while the gate still said they did.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { FIX, GATE, runVerify, selectGateSteps, usesNodeTooling } from "./gate.mjs";
import { parseJson } from "./lib/process.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/**
 * The pattern a glob stands for, as something that can be matched against a path.
 *
 * `**` crosses directories and `*` does not. The pattern is compared rather than run, because
 * the claim under test is that a name is reachable by the pattern — running the glob would only
 * prove that today's files pass.
 *
 * @param {string} pattern Glob as the gate spells it, with `/` separators.
 * @returns {RegExp} A matcher for the paths it reaches.
 */
function globToRegExp(pattern) {
  const segments = pattern.split("/");
  let source = "";
  let separatorPending = false;

  for (const [at, segment] of segments.entries()) {
    if (segment === "**") {
      source += (at > 0 ? "/" : "") + (at === segments.length - 1 ? "(?:[^/]+/)?" : "(?:[^/]+/)*");
      separatorPending = false;
    } else {
      if (separatorPending) {
        source += "/";
      }
      source += segment.replace(/[.+?^${}()|[\]\\]/gu, "\\$&").replace(/\*/gu, "[^/]*");
      separatorPending = true;
    }
  }

  return new RegExp(`^${source}$`, "u");
}

test("no two steps of the gate share a name", () => {
  const names = GATE.map((step) => step.name);

  assert.deepEqual(
    names.filter((name, at) => names.indexOf(name) !== at),
    [],
    "a repeated step name makes the summary count wrong"
  );
});

test("every fixer is a step the gate checks", () => {
  const checked = GATE.map((step) => step.name);

  for (const step of FIX) {
    assert.ok(
      checked.includes(step.name),
      `\`fix\` has a \`${step.name}\` step that \`check\` does not run`
    );
  }
});

test("every step is an action `run` knows how to execute", () => {
  const kinds = ["spawn", "tool", "here"];

  for (const step of GATE) {
    assert.ok(
      kinds.includes(step.action.kind),
      `step \`${step.name}\` has action kind \`${step.action.kind}\``
    );
  }
});

test("every tool step and fixer names a package this repository depends on", () => {
  /** @type {{devDependencies: Record<string, string>}} */
  const packageJson = parseJson(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  const declared = Object.keys(packageJson.devDependencies);

  for (const step of [...GATE, ...FIX]) {
    if (step.action.kind !== "tool") {
      continue;
    }
    assert.ok(
      declared.includes(step.action.packageName),
      `step \`${step.name}\` runs \`${step.action.packageName}\`, which package.json does not list`
    );
  }
});

test("every test file in the tree is one the test step reaches", () => {
  const step = GATE.find((candidate) => candidate.name === "gate-test");
  assert.ok(step, "the gate has no `gate-test` step");
  const pattern = step.action.kind === "spawn" ? step.action.args[1] : "";
  assert.ok(pattern, "the `gate-test` step is a spawn step carrying its glob");
  const matcher = globToRegExp(pattern);

  const found = fs
    .readdirSync(path.join(ROOT, "tools"), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".test.mjs"))
    .map((entry) => path.join(entry.parentPath, entry.name).split(path.sep).join("/"))
    .map((absolute) => path.relative(ROOT, absolute).split(path.sep).join("/"));

  assert.ok(found.length > 0, "the glob reached no test files at all");

  for (const file of found) {
    assert.match(file, matcher, `${file} is not one the \`gate-test\` step runs`);
  }
});

test("the gate's npm scripts are commands the gate dispatches", () => {
  const source = fs.readFileSync(path.join(ROOT, "tools", "gate.mjs"), "utf8");
  /** @type {{scripts: Record<string, string>}} */
  const packageJson = parseJson(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  const scripts = packageJson.scripts;

  for (const name of ["setup", "check", "fix", "verify"]) {
    assert.match(
      scripts[name],
      new RegExp(`gate\\.mjs ${name}\\b`, "u"),
      `npm script \`${name}\` does not call \`gate.mjs ${name}\``
    );
    assert.match(source, new RegExp(`case "${name}":`, "u"), `gate.mjs dispatches no \`${name}\``);
  }
});

test("the gate's answer is the process's exit code", () => {
  const source = fs.readFileSync(path.join(ROOT, "tools", "gate.mjs"), "utf8");

  assert.match(source, /main\(\)\.then\(/u, "`main`'s answer is discarded rather than used");

  const settled = spawnSync(process.execPath, [path.join(ROOT, "tools", "gate.mjs"), "help"], {
    cwd: ROOT,
    encoding: "utf8"
  });

  assert.equal(
    settled.status,
    0,
    "`gate.mjs help` should succeed, and say so through its exit code"
  );
  assert.match(settled.stdout, /check \[step\.\.\.\]/u);
  assert.match(settled.stdout, /\bverify\b/u);
  assert.match(settled.stdout, /Steps:/u);

  const refused = spawnSync(
    process.execPath,
    [path.join(ROOT, "tools", "gate.mjs"), "no-such-command"],
    { cwd: ROOT, encoding: "utf8" }
  );

  assert.equal(refused.status, 1, "a command the gate does not know must exit non-zero");
});

test("selectGateSteps deduplicates and preserves canonical GATE order", () => {
  const all = selectGateSteps([]);
  assert.ok("selected" in all);
  assert.deepEqual(all.selected, GATE);
  assert.deepEqual(all.skipped, []);

  const subset = selectGateSteps(["build", "prettier", "build"]);
  assert.ok("selected" in subset);
  assert.deepEqual(
    subset.selected.map((step) => step.name),
    ["prettier", "build"]
  );
  assert.equal(subset.skipped.length, GATE.length - 2);
  assert.ok(!subset.skipped.includes("prettier"));
  assert.ok(!subset.skipped.includes("build"));

  const invalid = selectGateSteps(["prettier", "nonexistent", "nonexistent"]);
  assert.ok("unknown" in invalid);
  assert.deepEqual(invalid.unknown, ["nonexistent"]);
});

test("usesNodeTooling is true only when a selected step invokes an npm tool", () => {
  const pureOnly = selectGateSteps(["git-state", "gate-test"]);
  assert.ok("selected" in pureOnly);
  assert.equal(usesNodeTooling(pureOnly.selected), false);

  const withTool = selectGateSteps(["git-state", "prettier"]);
  assert.ok("selected" in withTool);
  assert.equal(usesNodeTooling(withTool.selected), true);
});

test("check [step...] runs a partial subset with warning and rejects unknown steps", () => {
  const partial = spawnSync(
    process.execPath,
    [path.join(ROOT, "tools", "gate.mjs"), "check", "git-state"],
    { cwd: ROOT, encoding: "utf8" }
  );

  assert.equal(partial.status, 0, "a passing single-step check should exit 0");
  assert.match(partial.stdout, /--- git-state ---/u);
  assert.match(partial.stdout, /skipped \(\d+\):/u);
  assert.match(partial.stdout, /partial run/u);

  const unknown = spawnSync(
    process.execPath,
    [path.join(ROOT, "tools", "gate.mjs"), "check", "nonexistent"],
    { cwd: ROOT, encoding: "utf8" }
  );

  assert.equal(unknown.status, 1, "an unknown check step must exit non-zero");
  assert.match(unknown.stderr, /unknown check step\(s\): nonexistent/u);
  assert.match(unknown.stderr, /Available steps:/u);
});

test("fix, verify and setup reject unexpected CLI arguments", () => {
  for (const command of ["fix", "verify", "setup"]) {
    const result = spawnSync(
      process.execPath,
      [path.join(ROOT, "tools", "gate.mjs"), command, "prettier"],
      { cwd: ROOT, encoding: "utf8" }
    );

    assert.equal(result.status, 1, `\`gate.mjs ${command} prettier\` must exit non-zero`);
    assert.match(
      result.stderr,
      new RegExp(`\`${command}\` takes no arguments \\(got: prettier\\)`, "u")
    );
  }
});

test("verify runs fix followed by check and propagates non-zero exit codes", async () => {
  const freshTooling = () => undefined;

  /** @type {string[]} */
  const order = [];
  const ok = await runVerify(
    () => {
      order.push("fix");
      return Promise.resolve(0);
    },
    () => {
      order.push("check");
      return Promise.resolve(0);
    },
    freshTooling
  );
  assert.equal(ok, 0);
  assert.deepEqual(order, ["fix", "check"]);

  /** @type {string[]} */
  const fixFailedOrder = [];
  const fixFailed = await runVerify(
    () => {
      fixFailedOrder.push("fix");
      return Promise.resolve(1);
    },
    () => {
      fixFailedOrder.push("check");
      return Promise.resolve(0);
    },
    freshTooling
  );
  assert.equal(fixFailed, 1);
  assert.deepEqual(fixFailedOrder, ["fix", "check"]);

  /** @type {string[]} */
  const bothFailedOrder = [];
  const bothFailed = await runVerify(
    () => {
      bothFailedOrder.push("fix");
      return Promise.resolve(1);
    },
    () => {
      bothFailedOrder.push("check");
      return Promise.resolve(2);
    },
    freshTooling
  );
  assert.equal(bothFailed, 2);
  assert.deepEqual(bothFailedOrder, ["fix", "check"]);

  /** @type {string[]} */
  const checkFailedOrder = [];
  const checkFailed = await runVerify(
    () => {
      checkFailedOrder.push("fix");
      return Promise.resolve(0);
    },
    () => {
      checkFailedOrder.push("check");
      return Promise.resolve(2);
    },
    freshTooling
  );
  assert.equal(checkFailed, 2);
  assert.deepEqual(checkFailedOrder, ["fix", "check"]);

  /** @type {string[]} */
  const staleOrder = [];
  const stale = await runVerify(
    () => {
      staleOrder.push("fix");
      return Promise.resolve(0);
    },
    () => {
      staleOrder.push("check");
      return Promise.resolve(0);
    },
    () => "gate: the Node tooling is not installed."
  );
  assert.equal(stale, 1);
  assert.deepEqual(staleOrder, []);
});
