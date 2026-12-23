---
title: "High-risk tickets are reviewed inside the build"
ticket: 2
status: built
interactive: false
review: "medium"
baseline_revision: "ce57c3eb3f4726eaffa21bea9cdad28c7bf27925"
---

# High-risk tickets are reviewed inside the build: result

The rules bmad-lanes installs now tell BMAD's developer agent to review a ticket at level `high` when
`tickets.py find` prints `risk` `high` for it, and to land it only once that review is complete. A level
the person names comes first. Every other ticket keeps the project's level.

## What changed

- `assets/bmad-rules.toml`: a third activation step for `bmad-agent-dev`, a condition in front of her
  landing instruction, and in the `LANES` loop the level the person named, passed on to each worker.
- `assets/agents-section.md`: one sentence, and an exception for `bmad-build` and `bmad-build-auto`, whose
  rules stay as they were.
- `test/bmad-rules.test.ts`, with its row in `test/README.md`: one new test on what BMAD's renderer
  prints in both modes.

This repository's own `_bmad/custom/rules.toml` and `AGENTS.md` are output of `bmad-lanes update`, so they
get the change with the next release.

## Red runs

| Run | Failed with | Then |
| --- | --- | --- |
| New test, rules unchanged | `with a person: no step says how a high-risk ticket is reviewed` | wrote the rules |
| New test, rules written | `the landing step names no condition on the review` | the test was wrong: its pattern `[^.]*` stopped at the dot in `tickets.py`. The pattern now spells out the text between |
| After the review: what happens when a review is incomplete, for each mode | `with a person` | split the rule by mode |

An earlier run failed because the BMAD test project was not built yet. It proved nothing and is not counted.

Four mistakes were planted in the rules, one at a time. Three were caught: the person's level left out, the
landing condition left out, and `LANES` not passing the level on. The fourth, a rule that sets `review` for
every ticket, was missed, because a project's own setting hid it. The test now also resolves the skill in
a project with no setting, and catches it.

## Verification & AC Proof

| ID | Implementation (file:line) | Executed Test / Command | Observed Result |
| --- | --- | --- | --- |
| REQ-27 | `assets/bmad-rules.toml:74` | rules test, both modes; field test, ticket 1 | step rendered before `## Dispatch`; result file says `review: "high"` in a project set to `low` |
| REQ-28 | `assets/bmad-rules.toml:74`, `:89`, `:97` | rules test, both modes | exception rendered; `LANES` passes the level on. NOT VERIFIED with a live agent |
| REQ-29 | `assets/bmad-rules.toml:74` | rules test, both modes; field test, ticket 2 | the rules set no level; result file says `review: "low"`, the project's own |
| REQ-30 | `assets/bmad-rules.toml:74`, `:97` | rules test, both modes | condition rendered before `run .lanes/lanes land now`. NOT VERIFIED with a live agent whose review fails |
| INV-1 | no change to the rules on merging | rules tests, as before | pass |
| INV-3 | no change in `src/` | `npm test`; BMAD's `--check` on every skill | 208 passed, 0 failed, 2 `todo` by design; no errors and no warnings; `npm run typecheck` clean |
| OKR-1 | the five review sessions of #159 have no more cause | none | NOT VERIFIED: the owner counts after the release (REQ-71) |

### Field test, 2026-12-23

A scratch BMAD 7.3.0 project with these rules installed by `src/bmad-lanes.ts`, `review = "low"` in its own
`_bmad/custom/bmad-agent-dev.toml`, no forge, and one lane for each ticket. Each ticket went to a fresh
agent with `/bmad-agent-dev auto ticket <n>`; neither was told anything about review.

| Ticket | `risk` | `review:` in the result file | Reviewers | Landed |
| --- | --- | --- | --- | --- |
| 1 | `high` | `high` | four in parallel, then one over the whole result; all finished | once, after the review |
| 2 | `low` | `low` | two passes by the builder, as BMAD's `low` is | yes |

- The agents were subagents of this session, since a new `claude` process cannot run in a lane's sandbox
  (ADR 0007).
- Both ran in autonomous mode, on the text before its last two edits: the clause "which is the default the
  step names", and what to do with a person when a review is incomplete.

## Facts checked

| Fact | Where |
| --- | --- |
| `tickets.py find` prints `risk`: `low`, `medium`, `high` or empty | its output for this ticket, and `_bmad/method/scripts/tickets.py:3573` |
| BMAD's review step takes "the level the user asked for", else the project's | `.claude/skills/bmad-agent-dev/references/review-gate.md:1` |
| An incomplete review: with a person it pauses "for a retry or an explicit change of level"; unattended it stops before the commit and marks the ticket `blocked` | the same file, lines 22 and 24 |
| `high` is four reviewers, then one fresh sweep after the fixes | `references/review-high.md` in the same skill |
| `activation_steps_append` renders before the list of actions, `on_complete` after the commit step | BMAD's renderer, in the test |

All of it is from BMAD 7.3.0, installed here.

## Rulings

- Ruling: a high-risk ticket gets `high` even in a project whose own default is a deeper level it added,
  such as `xhigh` - REQ-27 says `high`, and nothing orders a project's own levels - such a project would see
  a lighter review on its high-risk tickets than on the others, until it redefines `high` in
  `_bmad/custom/bmad-agent-dev.toml`.
- Ruling: a project that turned the level `high` off gets no lighter review in its place. Unattended, its
  high-risk tickets end `blocked` - REQ-30 - a person has to name a level for each.

## Review

Level `medium`, BMAD's default: one fresh reviewer, two passes, over all four files and their callers. It did
not open `test/installer.test.ts` or the prose guide; the builder checked both, and the first
tests nothing about these texts. The reviewer did not see the fix below; the tests cover it.

- **Fixed (medium):** with a person in the chat, the rule ended the ticket `blocked` when the review was
  incomplete, where BMAD's own step asks the person for a retry or another level, and a level they chose
  then did not count for landing. The rule now follows BMAD in each mode.
- **Rejected:** none.

## For the owner

- Both field-test agents remarked that in `finalize.md` the landing instruction comes after BMAD's closing
  report. An agent that stops at the report would not land. Neither did, and 1.6.0 has the same order.
