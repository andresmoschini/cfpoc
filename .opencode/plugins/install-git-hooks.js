// Installs this repository's git hooks, which nothing but a session would otherwise install.
// `.claude/settings.json` and `.agents/hooks.json` do the same through `SessionStart` entries;
// this is the same arrangement for OpenCode, and it exists for a reason worth stating: a commit
// made with the hooks absent runs no gate and says nothing, which is worse than a hook that fails
// loudly.
//
// OpenCode V2 shape: a default export carrying an `id`, with `setup` holding the work.
//
// The two flags on the command are load-bearing. `--local` and `-C` together mean a session whose
// working directory is not a checkout writes nothing at all, where a bare `git config` outside a
// repository would set the global config and change every other repository on the machine.
//
// There is no `import { Plugin } from "@opencode/plugin"` here, and its absence is deliberate:
// OpenCode requires that package to be resolvable from this file's directory, and nothing in the
// tree provides it. A default export carrying `id` and `setup` is the whole loader contract.

const HOOKS_PATH = ".githooks";

export default {
  id: "cfpoc.git-hooks",
  async setup(ctx) {
    const directory = ctx.location.directory;
    try {
      const child = Bun.spawn(
        ["git", "-C", directory, "config", "--local", "core.hooksPath", HOOKS_PATH],
        {
          stdout: "ignore",
          stderr: "pipe"
        }
      );
      const code = await child.exited;
      if (code !== 0) {
        throw new Error(await new Response(child.stderr).text());
      }
      console.log(`[cfpoc] git hooks installed: core.hooksPath=${HOOKS_PATH} in ${directory}`);
    } catch (error) {
      // Logged and swallowed on purpose: a hook installer that can stop a session is worse than
      // the gap it closes. The boundary that actually holds is CI.
      console.warn(
        `[cfpoc] could not set core.hooksPath; commits from this session run no gate.\n` +
          `  ${error}\n  Run: git config --local core.hooksPath ${HOOKS_PATH}`
      );
    }
  }
};
