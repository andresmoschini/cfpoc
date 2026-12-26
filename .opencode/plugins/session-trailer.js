// Carries the OpenCode session id into the commit message, the way the `commit-msg` hook already
// arranges it for Claude Code and Antigravity. Those clients export their session variables into
// the environment of their shell tools; OpenCode exports no session id variable by itself, so the
// id is captured here and injected into the shells the agent creates.
//
// The two hooks do one job between them. `context` runs immediately before an agent model request
// and carries the session id, so the value below is the session that is about to act rather than
// whichever one started last. `shell.create.before` then puts it in the environment of every shell
// the agent spawns, and `git commit` inherits it as a child of that shell.
//
// Two registrations rather than one, because a plugin file that throws takes its own behavior down
// with it: install-git-hooks.js must keep working whether or not this one loads.
//
// There is no `import { Plugin } from "@opencode/plugin"` here, for the reason
// install-git-hooks.js gives: a default export carrying `id` and `setup` is the whole contract.

const VARIABLE = "CFPOC_SESSION_ID";

export default {
  id: "cfpoc.session-trailer",
  setup(ctx) {
    let sessionID;

    ctx.session.hook("context", (event) => {
      if (event.sessionID) sessionID = event.sessionID;
    });

    ctx.shell.hook("create.before", (event) => {
      if (sessionID) event.env[VARIABLE] = sessionID;
    });

    console.log(`[cfpoc] session trailer armed: ${VARIABLE} reaches every shell the agent spawns`);
  }
};
