# cfpoc — instructions for agents

Follow the rules below in every session. Rules live only in `AGENTS.md` and `CONTRIBUTING.md` (if
they disagree, flag it in the first paragraph and ask; `CONTRIBUTING.md` governs meanwhile). Read
other docs and skills only when your task touches their area:

| When working on                                                            | Read                                    |
| -------------------------------------------------------------------------- | --------------------------------------- |
| Gate steps, `tools/`, formatters, dependencies, `.githooks/`, or deploying | `CONTRIBUTING.md`                       |
| Architecture, API endpoints, local D1/Wrangler setup, and `demo.http`      | `README.md`                             |
| Multi-PR feature blocks (plan, execute, review)                            | `.agents/skills/stacked-block/SKILL.md` |
| Pull request body                                                          | `.github/pull_request_template.md`      |

## Gate and verification

- `npm run check` (`tools/gate.mjs`) is the single definition of green (pre-commit, CI, terminal).
  Never add a check outside it, and never commit with `--no-verify`.
- After changing dependencies or the lockfile, run `npm run setup`.
- Iterate with focused runs: `node tools/gate.mjs check <step...>` (subset in canonical order, never
  a substitute for the full gate), `npm test`, `node --test tools/gate.test.mjs`, `npm run fix`.
- At commit and PR boundaries, run `npm run verify` (runs `fix`, then `check`); CI and `pre-commit`
  still run pure `npm run check`.
- Report what actually ran: "the gate is green" applies only to `npm run check` (or a passing
  `npm run verify`), never to a focused run.

## Invariants

- **English in the repository.** Code, comments, docs, commits, and PRs are in English, preserving
  only the existing Spanish comments in `demo.http`.
- **Secrets stay local.** Never read, expose, or commit `.env` or `.dev.vars`.
- **Manual deploy only.** Production deploys happen via the manual `Deploy` workflow dispatch; never
  deploy automatically on merge.
- **Ask before adding dependencies.** Pin exact versions and prefer releases at least 7 days old.

## Session hygiene

- **Read the part, not the file.** Use line ranges or grep with context; name files instead of
  copying their contents into prose.
- **Delegate cross-file discovery** to a read-only research subagent when available.
- **Scope git output.** Prefer `git status -s`, `git diff --stat`, and path-scoped diffs.
- **Do not poll background tasks.** Stop tool calls and wait for the completion notification.
- **Flag disagreements first.** If code and docs disagree, say so in the first paragraph and ask
  which one is right rather than reconciling silently; measure before asserting.
- **Keep sessions scoped.** One session, one unit of work; compact or start fresh on scope shifts.

## Commits and stacks

- **Change flow.** Default to one stage (`NNN-slug`, `Closes #NNN`) for _Two-Way Doors_ (reversible
  fixes, refactors, incremental features). Use two stages (`NNN-slug-deciding` with `Refs #NNN` →
  `NNN-slug-building` with `Closes #NNN`) only for _One-Way Doors_, and `stacked-block` for planned
  multi-PR blocks.
- **Atomic commits.** Conventional Commits, one unit of behavior per commit, each passing
  `npm run check` on its own. Follow Kent Beck's order: _preparatory_ refactors first, then small
  _behavior_ commits with tests. If a subject needs "and", split it.
- **Linear history.** On working branches, never `git merge` or plain `git pull`; rebase instead.
  For stacks, use `git rebase --update-refs` or `git rebase --onto` and
  `git push --force-with-lease`.
