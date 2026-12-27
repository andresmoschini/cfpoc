# Contributing

## Setup

```bash
npm run setup
git config --local core.hooksPath .githooks
```

`npm run setup` runs `npm ci`, installing strictly from `package-lock.json`, and records a copy of
that lockfile inside `node_modules/`. `npm run check`, `npm run fix`, and `npm run verify` compare
that record by content and refuse to start without it: a gate that ran half its steps would print a
passing summary for half a gate, which is worse than refusing. Re-run `npm run setup` after changing
dependencies or switching to a lockfile that differs.

The second command is not optional if you want the hooks outside an agent session. `core.hooksPath`
is a local setting, so it does not travel with a clone; run it once per checkout (agent sessions
install it automatically on `SessionStart`). Without it Git looks for hooks in `.git/hooks`, which
this repository does not use.

Requires Node 22.18.0, named in [.nvmrc](.nvmrc). `nvm use` reads it.

## The quality gate

`npm run check` (`tools/gate.mjs`) is the whole gate, and it is the only definition of "green".
Locally, `npm run verify` runs `fix` followed by `check` (short-circuiting only when Node tooling is
missing or stale, so `check` still surfaces every remaining problem after an unfixable fixer error)
and returns non-zero if either phase fails. CI and `pre-commit` run pure `npm run check`.

Passing step names to `check` (`node tools/gate.mjs check <step...>` or
`npm run check -- <step...>`) runs only those steps in their canonical order, lists what was
skipped, and warns that a partial run does not replace the full gate. `setup`, `fix`, and `verify`
reject unexpected positional arguments.

| Step           | What it checks                                                                 |
| -------------- | ------------------------------------------------------------------------------ |
| `git-state`    | Line endings per `.gitattributes` and tracked hooks (`100755` + `#!/bin/sh`)   |
| `prettier`     | Formatting of Markdown, JSON, JSONC and TypeScript, prose width included       |
| `markdownlint` | Markdown structure: heading levels, duplicate headings, bare URLs, code fences |
| `editorconfig` | Line endings, final newlines and trailing whitespace on every tracked file     |
| `cspell`       | Spelling, in code and prose alike, in English and in Spanish                   |
| `types`        | `tsc --noEmit`: the Worker and its tests typecheck                             |
| `test`         | The vitest suite (`test/**/*.test.ts`)                                         |
| `gate-test`    | The gate's own shape, helper, and harness config tests (`tools/**/*.test.mjs`) |
| `build`        | The Worker bundles and its bindings resolve, without uploading                 |

Every step runs even after one fails, so a single run reports everything wrong rather than making
you fix problems one at a time. A step passes or fails on its exit code alone. That has one known
hole: `build` runs `wrangler deploy --dry-run`, which bundles without contacting Cloudflare, so it
proves the Worker compiles and nothing about whether a real deploy would be accepted.

The orchestrator (`tools/gate.mjs` and `tools/lib/`) uses Node built-ins only. Each npm tool is
spawned directly from its package `bin` entry via `tools/lib/npm-tool.mjs`, never through
`node_modules/.bin` shims or a shell, so checkouts under paths with spaces work on Windows. `npm`
itself is the only exception, for `setup`.

A full run takes about 7 seconds warm and 8 cold, which is what makes it usable as a pre-commit
hook. Measured per step on Windows: `wrangler` 1955 ms, `cspell` 1575 ms cold and 1130 ms warm,
`prettier` 1064 ms, `vitest` 821 ms, `markdownlint` 654 ms, `editorconfig-checker` 339 ms, `tsc` 265
ms.

### What the spell check reads

`cspell` gets three globs, `**/*`, `.*/**` and `.*`, and all three are needed. Measured with
[scripts/probe-cspell-coverage.sh](scripts/probe-cspell-coverage.sh), which puts a word no
dictionary has into each tracked file in turn and asks whether cspell reports it.

| Globs               | Files cspell reads |
| ------------------- | ------------------ |
| `**/*`              | 14 of 33           |
| `**/*` `.*/**`      | 20 of 33           |
| `**/*` `.*/**` `.*` | 31 of 33           |

A leading dot does not match `**/*`, so every dotfile and dot-directory is skipped by it:
`.githooks/`, `.github/`, `.vscode/` and `.gitattributes` itself go unchecked while the step reports
success. `.*/**` covers what is inside the dot-directories, and `.*` covers the dotfiles in the
root, which `.*/**` does not reach because it needs something after the dot.

The 2 left out are named in `cspell.json`'s `ignorePaths`: `package-lock.json` and
`project-words.txt`. Run the probe after changing the globs. It answers what the step reads, which
is not the same question as what was intended.

### Automatic fixes

```bash
npm run fix
```

Runs `prettier`, `markdownlint`, `editorconfig`, and `git-state` in their writing modes instead of
their checking modes, in that order: the content formatters first, `editorconfig` for files none of
them parse, and `git-state` last because it normalizes line endings per `.gitattributes` and marks
tracked hooks executable (`100755`) in the Git index. `npm run fix` does not guarantee
`npm run check` passes afterward. `cspell` cannot fix a spelling, and `types`, `test`, `gate-test`,
and `build` have nothing to repair. Use `npm run verify` to run `fix` followed by `check`.

In VS Code the same thing happens on save, for the files prettier can parse. See
[.vscode/settings.json](.vscode/settings.json).

### Which tool owns which file

Two tools disagreeing about the same file is a gate that can never go green, so each concern has one
owner.

- **Markdown** is split. Prettier owns anything it can rewrite, line width included, which is why
  markdownlint's `MD013` is off: prettier guarantees the width by reflowing, while markdownlint
  could only report it and leave you to re-cut paragraphs by hand. markdownlint owns what prettier
  cannot express, like a heading level that skips or a code fence with no language.
- **TypeScript** belongs to prettier for layout and to `tsc` for everything else. There is no linter
  step; see [Pending](#pending).
- **Everything else tracked** belongs to `editorconfig-checker`: `.nvmrc`, `.gitignore`,
  `migrations/*.sql`, the files in `.githooks`, and the dotfiles prettier cannot infer a parser for.
  Its indent-size check is off in [.editorconfig-checker.json](.editorconfig-checker.json), because
  prettier uses alignment as well as indentation and an aligned continuation line is not a multiple
  of the indent size by definition.
- **`.editorconfig`** is read by prettier and by `editorconfig-checker`, so indentation and line
  endings are configured once and obeyed by both.
- **`.gitattributes`** decides line endings for Git, which is the third reader of the same concern
  and the one that refuses a CRLF file rather than converting it.

### When a check fails

- **`cspell` flags a word.** Decide which it is. A misspelling gets fixed. A genuine term that
  neither dictionary knows goes in [project-words.txt](project-words.txt). A Spanish word belongs
  there only when the Spanish dictionary genuinely lacks it: a Spanish typo is still a typo and gets
  fixed.
- **`cspell` flags a shell keyword in `.githooks/`.** It should not: `cspell.json` loads the shell
  word list, because those files carry no extension and cspell would otherwise read them as plain
  text. If it does, the dictionary path in `cspell.json` is wrong.
- **The gate fails on a file you did not touch.** Check the line endings. `git add --renormalize .`
  applies `.gitattributes` to what is already tracked, and it is the fix for a file that was
  committed with CRLF before the rule existed.

## Dependency policy

Ask before adding a dependency. A new dependency is a decision about what this repository runs, and
the gate exists to hold that line, so it is not a change an agent takes on its own. When one is
agreed:

- Pin it exactly. No ranges: `package-lock.json` plus exact pins is a tree two people can reproduce,
  and [renovate.json](renovate.json) proposes updates as their own reviewed changes.
- Prefer a release published at least 7 days ago, so a bad release has had time to be noticed.
  `renovate.json` encodes the same cooldown and merges only patches automatically, and minors of
  dependencies at 1.0.0 or above.
- Lifecycle scripts are disabled in [.npmrc](.npmrc) (`ignore-scripts=true`), so `npm run setup`
  never executes package install scripts.
- Gate tooling belongs in `devDependencies`; `tools/gate.mjs` spawns each tool's declared `bin`
  entry point directly via `tools/lib/npm-tool.mjs`, so a package that publishes no `bin` entry
  cannot be a gate step.

## Pending

### A linter

There is no ESLint step, on purpose rather than by omission. `typescript-eslint@8.71.0` declares
`typescript >=4.8.4 <6.1.0` as its peer range and this project is on `typescript@7.0.2`, so
`npm install typescript-eslint` fails with `ERESOLVE`. Installing it with `--legacy-peer-deps` would
get a tree that npm does not consider supported, and the failure mode of that is a lint rule
silently reading the wrong AST rather than an error.

<!-- Three words in this file are not English and are not worth a dictionary entry for the whole
     repository: ERESOLVE is npm's own code for an unresolvable dependency tree, OPENCODE is the name
     of this harness, and Wqgrkgi is a fragment of a real session id quoted below. -->
<!-- cspell:ignore ERESOLVE OPENCODE Wqgrkgi -->

When `typescript-eslint` widens its range to include TypeScript 7, add it as a `lint` step in
[tools/gate.mjs](tools/gate.mjs) and put its rules in a flat `eslint.config.js`. Until then,
`tsc --strict` is the only static check the TypeScript gets.

A biome-based linter would work today and would replace prettier rather than sit beside it. That is
a different decision from the one recorded here, and it is not taken.

## The hooks

`pre-commit` refuses in-progress merge commits on working branches (Git skips `pre-merge-commit`
when a merge pauses for conflict resolution or uses `--no-commit`) and then runs the gate.
`pre-merge-commit` refuses merge commits outside `main` so working branches stay linear by rebasing.
`commit-msg` stamps the session trailers and then checks the message with commitlint. All three live
in `.githooks/` and are installed locally with `git config --local core.hooksPath .githooks`. Three
`SessionStart` arrangements set it automatically when an agent session opens:
`.claude/settings.json` (Claude Code), `.agents/hooks.json` (Antigravity), and
`.opencode/plugins/install-git-hooks.js` (OpenCode, keeping `session-trailer.js` separate so a
failing plugin only affects its own concern). The gate's `git-state` step verifies from the Git
index that every tracked hook has mode `100755` and starts with `#!/bin/sh`, and
`tools/lib/agent-config.test.mjs` verifies that all three installers target `.githooks` with
`--local`.

`pre-commit` has a known limitation: it checks the working tree, not the staged snapshot. With
unstaged changes present, or after `git add -p`, it verifies files that are not exactly the ones
being committed, so a commit can pass the hook and still be broken. Stashing to fix that risks
losing work when the hook is interrupted, which is a worse failure than the one it prevents. CI is
the enforcement boundary; the hook is fast feedback, not the guarantee.

### The session trailers

`commit-msg` stamps one trailer per active agent client when the corresponding environment variable
is present and matches its expected shape:

| Environment variable          | Expected shape | Trailer key                 |
| ----------------------------- | -------------- | --------------------------- |
| `CLAUDE_CODE_SESSION_ID`      | UUID           | `Claude-Resume:`            |
| `CFPOC_SESSION_ID`            | `ses_<id>`     | `OpenCode-Session:`         |
| `ANTIGRAVITY_CONVERSATION_ID` | UUID           | `Antigravity-Conversation:` |

Three keys because no client's id can resume another's conversation. Claude Code and Antigravity
export their variables directly into the shells they spawn; OpenCode exports no session id variable
by itself, so `.opencode/plugins/session-trailer.js` injects `CFPOC_SESSION_ID` into every shell the
agent spawns. `git commit` runs as a child of that shell and inherits the value of the session that
is committing.

Example trailer:

```text
OpenCode-Session: ses_f07f7ce68ffe8E1Wqgrkgi4Snv
```

Three things are worth knowing about it:

- It is written as a trailer, not as a free-standing line, because a line that is not a trailer at
  the end of a message invalidates the whole block.
- `--if-exists doNothing` keeps `git commit --amend` from stamping a second, different value.
- When a variable is absent, or malformed, nothing is stamped and the commit proceeds. A commit with
  no trailer is fine. A commit carrying somebody else's is not, and failing the commit over this
  would be worse than either.

The guards that decide whether to stamp are tested:

```bash
sh scripts/test-session-guard.sh
```

It reads the guards out of the hook and runs them against valid and invalid values for all three
variables, so it cannot drift from the patterns it is checking. Add a value there when an id format
changes.

## Commits

[Conventional Commits](https://www.conventionalcommits.org/), checked by commitlint in the
`commit-msg` hook. A subject reads `type: summary`:

```text
feat: accept an ISO timestamp with an offset
```

One rule is off, and it is worth knowing which. `footer-leading-blank` is disabled in
[commitlint.config.mjs](commitlint.config.mjs), because the parser reads any `token: value` line as
the start of the footer block. A body that contains a colon anywhere therefore makes the rule
inspect the prose line above that colon and report a blank line that is not missing:

```text
The split is
deliberate: a README that grows to 800 lines stops being read.
```

Measured, it fires on that and on three of the five message shapes tried. Since every commit here
has a prose body, the warning was on nearly every commit, which is the worst state for a linter to
be in: it teaches people to ignore it.

The risk the rule was standing in for is covered by the two things that own the trailer.
`commit-msg` writes it with `git interpret-trailers --in-place`, which writes the separating blank
line itself, and [scripts/test-session-guard.sh](scripts/test-session-guard.sh) asserts the stamp is
read back out of the trailers git leaves behind. Both test the trailer; the rule was a proxy for it
that also fired on prose. Setting `parserOpts.footerPattern` does not help, because the parser
ignores it, and that was measured rather than assumed.

`commitlint.config.mjs` also rejects ASCII control characters other than line feed and carriage
return, the bytes a PowerShell double-quoted backtick escape leaves behind. In PowerShell, pass
messages with backticks through a UTF-8 file (`git commit -F <file>`) or a single-quoted here-string
(`@' ... '@`), never a double-quoted string.

## Pull requests and reviews

Fill every section of [`.github/pull_request_template.md`](.github/pull_request_template.md); write
`None.` rather than deleting a section. Any GitHub review or review reply published by an agent
begins with `_Review by: <tool> (<model>)_` on its first line so human reviewers can tell which tool
and model authored each pass.

In PowerShell, pass a pull request body or review payload that contains backticks through a UTF-8
file (`gh ... --body-file <file>`, `gh api --input <file.json>`) or a single-quoted here-string
(`@' ... '@`), because a double-quoted string turns each backtick into an escape.

## CI

- [`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs `npm run check` on every push to
  `main` and every pull request. It calls the same entry point the hook does, so the two cannot
  disagree.
- [`.github/workflows/commitlint.yml`](.github/workflows/commitlint.yml) validates Conventional
  Commits on pull requests and pushes to `main`. Commit messages live in history rather than in the
  working tree, so they are checked in CI and the `commit-msg` hook rather than in `npm run check`.
- [`.github/workflows/linear-history.yml`](.github/workflows/linear-history.yml) refuses merge
  commits in pull requests, backing up the local `pre-merge-commit` and `pre-commit` hooks.
- [`.github/workflows/audit.yml`](.github/workflows/audit.yml) runs
  `npm audit --audit-level=moderate` weekly (Mondays at 06:00 UTC) and on manual dispatch; it stays
  outside `npm run check` because it needs the network and reflects newly published advisories
  rather than the commit's tree.

## Deploying

[`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) is manual: open the Actions tab, pick
**Deploy**, and press **Run workflow**. It publishes the selected ref, which defaults to `main`.

It is manual on purpose. `wrangler deploy` promotes a version atomically and can be rolled back. A
D1 migration cannot be, and deploying the previous commit does not undo one. A deploy that fired on
merge would have two failure modes with very different recoveries: the Worker version is wrong for a
few minutes, or the schema is wrong and the old Worker no longer runs against it. Only the first is
self-healing.

The workflow still runs `npm run check` before deploying. CI already gates every push, so it could
trust that verdict, but it can also be dispatched against a commit whose CI run has not finished or
was cancelled, and publishing then would mean trusting a check that never reported.

### The `apply_migrations` input

Off by default. Ticking it applies every pending D1 migration to the remote database before the
deploy. The workflow prints the list of pending migrations first, so the tick is informed. Wrangler
applies each migration in its own transaction and records it, so a failure part-way leaves the
earlier ones applied: read the list before ticking it.

A token with the permissions above can publish without ticking it. The tick only does something once
a new file lands in `migrations/`, and `npx wrangler d1 migrations list cfpoc-events --remote` is
what says whether that is pending.

Migrations also stay available by hand:

```bash
npm run db:migrate:remote
```

### What has to be configured once, in GitHub

Under **Settings → Environments**, create an environment named `production`:

| Kind     | Name                    | Value                                      |
| -------- | ----------------------- | ------------------------------------------ |
| Secret   | `CLOUDFLARE_API_TOKEN`  | An API token, permissions below            |
| Secret   | `CLOUDFLARE_ACCOUNT_ID` | `e03df910670b7af814f102cdcfc0996b`         |
| Variable | `WORKER_URL`            | `https://cfpoc.andresmoschini.workers.dev` |

The token needs three account permissions and no zone permission at all:

```text
Account | Workers Scripts  | Edit   -> wrangler deploy
Account | D1               | Edit   -> d1 migrations list, and apply when ticked
Account | Account Settings | Read   -> requested by wrangler itself
```

Scope the account resources to that one account rather than to all accounts, and give the token an
expiry. It can publish code and write to the production database, so the expiry is what limits the
damage if it ever leaks.

**Cloudflare's own "Edit Cloudflare Workers" template is not enough**, and that is worth knowing
before you build the token from it. Measured against Cloudflare's published list of what the
template grants, and against [deploy.yml](.github/workflows/deploy.yml): the template gives Workers
Scripts Write, Workers KV Storage Write, Workers R2 Storage Write, Workers Tail Read, Account
Settings Read, Workers Routes Write at the zone level, and two user-level reads. It does not give
D1.

Meanwhile the "Show what is about to be published" step runs `wrangler d1 migrations list --remote`
on every deploy, with no condition on it. A token built from the template alone therefore fails
there, before anything is published. Failing before the deploy is the right failure, but it is still
a deploy that does not work, so the D1 permission is not optional.

The template's other permissions can be dropped. KV, R2 and Tail are unused by this project. The
zone-level Workers Routes Write is unused too, because the Worker is served from `*.workers.dev`
rather than from a route on a zone.

To check a token before dispatching a deploy, run the two commands the workflow runs. Both are
reads, so neither publishes anything. Environment variables take precedence over a local
`wrangler login`, which is what makes this a test of the token rather than of your session:

```bash
CLOUDFLARE_API_TOKEN=<token> npx wrangler deployments list --name cfpoc
CLOUDFLARE_API_TOKEN=<token> CLOUDFLARE_ACCOUNT_ID=e03df910670b7af814f102cdcfc0996b \
  npx wrangler d1 migrations list cfpoc-events --remote
```

`CLOUDFLARE_ACCOUNT_ID` is not really a secret: it is the account id from the Cloudflare dashboard.
It is named as a secret rather than a variable so every step that talks to Cloudflare carries its
credentials the same way. It is **not** in `wrangler.jsonc`, which holds the D1 `database_id` and no
account, so this secret is the only place the account id is recorded for CI. Anything else depends
on `wrangler login`, which a runner does not have.

`WORKER_URL` is used for the health check after the deploy. The environment name is what attaches
required reviewers later, without moving the credentials anywhere.

### The production token is not in GitHub

`EVENTS_API_TOKEN` lives in Cloudflare as a Wrangler secret, which is environment-level rather than
version-level. A deploy neither carries it nor can delete it, so there is no application secret to
rotate in this repository and nothing to leak through a workflow log.
