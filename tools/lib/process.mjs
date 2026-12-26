// The subprocess wrappers the repository's automation shares.
//
// `setup` drives `npm` and `git-state` drives `git`, and both want the same two shapes: a command
// whose progress the operator watches, and a command whose output is read back. Keeping them here is
// what lets the logic that decides *what* to run stay in plain functions that take values and return
// `Result`, in the module that owns the decision. `reportFailure` is the third shape, shared by the
// steps that are a function of this repository's own code rather than a command: it is where their
// `Promise` becomes the boolean the gate asks a step for.

import { spawn } from "node:child_process";

/**
 * Runs `program` with `args` from `cwd`, inheriting the child's stdio so its progress streams to the
 * operator as it happens. Used for the gate steps, which are worth watching live.
 *
 * @param {string} root Workspace root, which is where the child runs unless `cwd` says otherwise.
 * @param {string} program Executable name, resolved through `PATH`.
 * @param {string[]} args Arguments passed to `program`.
 * @param {string} [cwd] Directory to run from, for the one step that must not be run from the root.
 * @returns {Promise<boolean>} Whether it exited successfully.
 */
export function runVisible(root, program, args, cwd = root) {
  return new Promise((resolve) => {
    const child = spawn(program, args, { cwd, stdio: "inherit" });

    child.on("error", (error) => {
      process.stderr.write(`gate: could not run \`${program}\`: ${error.message}\n`);
      resolve(false);
    });

    child.on("close", (code) => resolve(code === 0));
  });
}

/**
 * Runs `program` with `args` from `root` and returns its trimmed standard output.
 *
 * @param {string} root Workspace root.
 * @param {string} program Executable name, resolved through `PATH`.
 * @param {string[]} args Arguments passed to `program`.
 * @returns {Promise<string>} The captured standard output, trimmed.
 */
export function capture(root, program, args) {
  return captureUntrimmed(root, program, args).then((output) => output.trim());
}

/**
 * Runs `program` with `args` from `root` and returns its standard output as it came.
 *
 * Reading a file out of `origin/main` is the one caller that needs this: trimming would drop a
 * leading blank line and shift every line number reported back to the operator by one.
 *
 * @param {string} root Workspace root.
 * @param {string} program Executable name, resolved through `PATH`.
 * @param {string[]} args Arguments passed to `program`.
 * @returns {Promise<string>} The captured standard output.
 */
export function captureUntrimmed(root, program, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
    /** @type {Buffer[]} */
    const out = [];
    /** @type {Buffer[]} */
    const err = [];

    child.stdout.on("data", (/** @type {Buffer} */ chunk) => out.push(chunk));
    child.stderr.on("data", (/** @type {Buffer} */ chunk) => err.push(chunk));

    child.on("error", (error) =>
      reject(new Error(`could not run \`${program}\`: ${error.message}`))
    );

    child.on("close", (code) => {
      if (code === 0) {
        resolve(Buffer.concat(out).toString("utf8"));
      } else {
        reject(
          new Error(
            `\`${program} ${args.join(" ")}\` exited with ${code}: ${Buffer.concat(err)
              .toString("utf8")
              .trim()}`
          )
        );
      }
    });
  });
}

/**
 * Parses JSON text as a `T` — the shape the caller asserts, checked against every use downstream.
 *
 * `JSON.parse` returns `any`, and the type-aware lint rules refuse an `any` at every assignment,
 * correctly: an unchecked `any` is a hole with whatever shape the next reader assumes. This is the
 * one place that `any` is admitted. Callers in this repository read package manifests, whose shape
 * a missing key breaks loudly at the use site rather than silently, and `tsc` under `checkJs`
 * verifies the uses against the `T` claimed here.
 *
 * @template T
 * @param {string} text Text to parse.
 * @returns {T} The parsed value, believed to be a `T`.
 */
export function parseJson(text) {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-return -- the boundary this helper exists to be
  return JSON.parse(text);
}

/**
 * The `message` of whatever was caught, when it has one.
 *
 * A `catch` variable is `unknown` under `strict`, so reading `.message` or `.code` off it directly
 * is a type error — and was, here, an unchecked assumption that everything thrown is an `Error`.
 * These two are the one place that assumption is made carefully.
 *
 * @param {unknown} error What was caught.
 * @returns {string} Its message, or the value itself spelled out when it has none.
 */
export function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The `code` of whatever was caught, when it carries a string one — `ENOENT` and its kin.
 *
 * @param {unknown} error What was caught.
 * @returns {string | undefined} The code, or `undefined` when there is none worth reporting.
 */
export function errorCode(error) {
  if (error instanceof Error && "code" in error && typeof error.code === "string") {
    return error.code;
  }
  return undefined;
}

/**
 * Prints what went wrong, the way a subprocess step would, and answers whether the step passed.
 *
 * A step written as a function of this repository's own code has no exit code to hand back, so this
 * is where its rejected promise becomes the boolean `run` asks for — and it lives here rather than in
 * each of the two modules that need it, because two copies of it would be two places where the shape
 * of a step's failure is decided.
 *
 * @param {Promise<void>} outcome What the step did.
 * @returns {Promise<boolean>} Whether it passed.
 */
export async function reportFailure(outcome) {
  try {
    await outcome;
    return true;
  } catch (error) {
    process.stderr.write(`${errorMessage(error)}\n`);
    return false;
  }
}
