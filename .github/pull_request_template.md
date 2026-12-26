<!-- markdownlint-configure-file { "MD041": false } -->
<!-- A pull request body is not a document: its title is the pull request's, and a top-level heading
     here renders oversized on GitHub. Every other rule still applies. -->

<!--
  Before opening: `npm run verify` (runs `fix`, then `check`). A red gate costs a rewrite; `fix` is
  cheap.

  Every section stays. A section with nothing to say says "None." — a missing section reads as an
  oversight and costs the reviewer a question, where "None." is an answer.
  Strip these HTML comments before submitting so future readers do not pay for them.
-->

## What changes

<!-- One or two lines on what is different after this merges (in behavior a person can see) and
     what forced it (a bug report, a decision that had to be made, or a dependency change). -->

## The decision

<!-- The specification this serves, as `specs/NNNN-slug.md`, or the design decision and trade-offs
     for a one-stage change without a spec. Say "None." only when no decision beyond the obvious
     fix was made. -->

## Commit map

<!-- Each commit, marked preparatory (refactor, no behavior change) or behavior, with the spec
     criterion (`NNNN-A<n>`) it serves when applicable. A single behavior commit is expected when no
     refactor is needed. -->

## What proves it

<!-- Which test or contract check supports each rule or acceptance criterion (`NNNN-A<n>`). A
     criterion with no test, or a behavior commit with no test, is the gap this section exists to
     expose. -->

## Verified

<!-- What was run, and what was observed — not what is expected to happen. Say whether the full
     gate (`npm run check` / `npm run verify`) was green, and for a new guardrail or gate step, the
     run where it was made to fail on purpose and the run where it was restored. -->

## Blast radius

<!-- What breaks for someone who pulls this: a dependency that moved, a command that was renamed, a
     configuration file whose meaning changed. "Nothing; it is additive." is worth stating rather
     than leaving to be inferred. -->

## Worth a reviewer's attention

<!-- Risks, non-obvious trade-offs, operational follow-ups (for example, external app permissions),
     or specific files that deserve a closer look. Say "None." if there is nothing to flag. -->
