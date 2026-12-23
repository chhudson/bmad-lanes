---
title: "A landed lane watches its pull request"
ticket: 3
status: built
interactive: false
review: "medium"
baseline_revision: "d617c5d3f3391c8d7a2a31d432564690f4ff7197"
---

# A landed lane watches its pull request: result

`lanes watch` waits until there is news of the pull request this lane landed, prints one of `merged`,
`closed`, `checks-failed` or `conflict`, and exits. The rules have BMAD's developer agent run it in the
background after she lands, act on the news and watch again.

REQ-31's own check, `watch` in this lane on its own pull request, can only follow the landing. The closing
message of the session gives its result. What it depends on was measured before (Facts checked).

## What changed

- `src/watch.ts` (new): the verb. `src/contract.ts`: its arguments, output and place in the verb list;
  `CONTRACT_VERSION` stays 1. `src/cli.ts`: dispatch and help.
- `src/host.ts`, `src/github.ts`: `openPulls`, the open pull requests with draft flag, newest commit and
  checks, for all branches or one. An answer cut off half way now reads as "GitHub cannot be reached" in every
  verb; before, it made `status` fail.
- `src/verbs.ts`, `src/bmad.ts`: helpers `watch` shares with `heartbeat` and `status`, whose output is as it was.
- `assets/bmad-rules.toml`: the landing step and the `LANES` prompt. `assets/agents-section.md`: "After landing".
- `README.md`, `SECURITY.md`, `AGENTS.md`, `CLAUDE.md`, `test/README.md`.
- Tests: `test/acceptance/watch.test.ts` and `test/watch.test.ts` (new), and the fake GitHub's list with checks.

The release that carries this is a minor one, as the epic says. The plugin is unchanged: it installs from main
and has to work with the released `lanes`, which has no `watch`.

## Rulings

- Ruling: `closed` is told only at the second round in a row without the pull request, with main read again in
  between. A host can close a pull request before its merge shows on main. Cost if wrong: that news comes a
  minute later.
- Ruling: `conflict` comes before `checks-failed`, since landing again runs every check again.
- Ruling: a failed check counts only when GitHub's newest commit is the one origin's branch is at. Just after a
  push GitHub can still list the older commit, whose failure would count as a failed fix.
- Ruling: of a check that ran several times on a commit, the newest run counts. The ticket gate's workflow itself
  runs again when a pull request is edited.
- Ruling: `merged` is told before asking whose claim it is, as REQ-32 asks only whether the ticket is built on
  main. A claim another lane has taken over is refused as `lost`.
- Ruling: a host that cannot be read never ends `watch`, not even in its first round. stderr says when an outage
  starts and ends.
- Ruling: a plan that cannot be read on a new main is tried for ten rounds, then `watch` exits 1. uv may need PyPI
  for each new main, so this can pass; a plan that stays broken needs somebody.
- Ruling: a check that waits for somebody, or is in a state this version does not know, is `pending`.
- Ruling: she runs nothing for a failed check that deploys, publishes or needs a secret. No requirement says so;
  ADR 0013 speaks of "the project's own tests".

## Red runs

| Run | Failed with | Then |
| --- | --- | --- |
| 1. All tests of the verb, stubs in place | 21 of 27: `not built yet`, and `help lists watch` | wrote the verb |
| 2. More checks than one answer holds, merged during a round | `unread` was `[]` | a round keeps what an earlier one could not read |
| 3. Check runs the token may not read | `unread` was `[]`: read as no checks | a null counts as unread |
| 4. A lane that may not write the snapshot cache | `bmad-lanes-tree-…` left in the temporary folder | `dropOwnSnapshots` |
| 5. The rules, in both of her modes | `she is told to watch after she is told to land` | wrote the rules |
| 6. Review: an answer cut off half way | `watch` and `status` exit 1, `terminated` | read the body inside the same `try` |
| 7. Review: `tickets.py` fails once on a new main | exit 1, `Failed to fetch: https://pypi.org/simple/pyyaml/` | tried again |
| 8. Review: the lane claims another ticket | told to land 2.2, and nothing about 2.1 | says that nothing watches 2.1 now |

`test/package.test.ts` counted the verbs, 9. It now compares the list itself with the contract's. It is not
in the conformance suite, whose earlier tests are unchanged.

27 mistakes were planted, one at a time, in copies. Two survived at first: one showed that a test could not tell
two events apart, and it does now; the other was a condition that decided nothing, and it is gone.

## Facts checked

All on 2026-12-23, with git 2.54.0, Node 26.15.0 and Claude Code 2.1.357 on macOS.

| Fact | Where checked |
| --- | --- |
| A background command in this lane's sandbox goes on reaching origin and GitHub | here: 25 rounds in 24 minutes, none failed, and its end woke the session |
| `PullRequest` has `statusCheckRollup`, `headRefOid`, `isCrossRepository`; the values of `CheckConclusionState` and `StatusState`; `headRefName` filters the list, and null does not | GitHub's GraphQL schema, by introspection, and the query itself on this repository and cli/cli |
| 50 pull requests with 100 checks each cost 1 point | `rateLimit` in that query |
| The list holds every run of a check on a commit, older ones too | cli/cli's pull requests; `gh pr checks` drops them the same way (`aggregate.go`) |
| A missing repository answers 200, with `errors` beside a null | the query itself |
| A fine-grained token gets no check runs, as nulls with an error for each | docs.github.com, "Managing your personal access tokens" (no Checks API); cli/cli#12597 |
| git waits on a silent HTTP server until told not to: with `GIT_HTTP_LOW_SPEED_*` it gave up after the 3 s set, without them it still waited after 60 s | a local server that never answers |
| Background commands have no time limit in a session in a terminal, and 30 minutes to 2 hours in an unattended one; they are stopped when memory runs short after 30 idle minutes | code.claude.com, tools-reference and interactive-mode |
| An idle `--bg` session may be stopped an hour after it was last attached, unless pinned | code.claude.com, agent-view |

Not found out: whether a `--bg` session counts as unattended. The documentation does not say, and a lane cannot
start one. Not measured: a wait of hours, Linux (CI runs the suite there), and git over ssh on a silent connection.

## Field tests

Both in scratch projects with a bare remote, `install`ed from this branch. The agent was a subagent of this session
that got the rendered landing step and no other help. It started each `watch` in the background and ended its turn;
nobody wrote to it after that.

1. Conflict, then merge (REQ-41, REQ-43, REQ-44, REQ-47), with no host. Another lane changed the same line and was
   merged. 16 seconds later the agent had woken, merged main in, kept both changes, run the tests and committed; it
   landed again and watched again. After its own merge it said to close the session and run
   `npx bmad-lanes close beta` in the main checkout. It also said which things `watch` could not read.
2. Failed checks (REQ-45, REQ-47, REQ-48), against the fake GitHub, with the rules as the review left them. "Update
   branch" brought in a main that broke the lane's test on origin only. She pulled that merge, saw the test fail, fixed
   it, recorded it in the result file, committed, landed again 24 seconds after the push and watched again. Then a
   deploy check failed. She read its script, did not run it, reported it, said that nothing watches the pull request
   now, and stopped.

Not field-tested: a failed ticket gate and `closed`. The first test ran before the review changed the wording of the
rules.

## Verification & AC Proof

Tests are named by file and line: A is `test/acceptance/watch.test.ts`, W is `test/watch.test.ts`, R is
`test/bmad-rules.test.ts`. Code is `src/watch.ts`, and the rules are `assets/bmad-rules.toml`, unless another file is given.

| ID | Implementation | Executed Test / Command | Observed Result |
| --- | --- | --- | --- |
| REQ-31 | `watch` :52 | the probe under "Facts checked" | reached both for 24 minutes; `watch` itself, on this pull request: NOT VERIFIED until it has landed |
| REQ-32 | :105 | A:76, A:101, W:100, W:412 | `merged`, also before the call and between two reads |
| REQ-33 | :125 | W:108, W:120 | `closed` at the second look; not when opened again |
| REQ-34 | :139, `newestChecks` in `src/github.ts` | W:140, W:174, W:192 | the failed names; waits on a cancelled check and on a new commit's |
| REQ-35 | :135 | A:110, W:221 | `conflict` with `app/cart.ts` |
| REQ-36 | :157 | W:234, W:326 | rounds at least one interval apart; one in the first eight seconds by default |
| REQ-37 | :155 | A:134, W:234, W:272 | goes on through outages of either, then has its news |
| REQ-38 | :75, :108 | A:61 | exit 3, `no-claim`, for no claim, a released one and a held one |
| REQ-39 | :134 | A:110, W:340, W:355, W:380 | `unread` names each |
| REQ-40 | `src/contract.ts` :65 | A:53 | listed |
| REQ-41 | rules :99 | R:215; field test 1 | background command after landing |
| REQ-42 | rules :89, :99 | R:215 | the worker is told, and the loop says that nothing watches |
| REQ-43 | rules :101 | R:215; field test 1 | the `close` command, with the lane's name |
| REQ-44 | rules :103 | R:215; field test 1 | merged, resolved, tested, landed |
| REQ-45 | rules :104 | R:215; field test 2 | reproduced, fixed, landed |
| REQ-46 | rules :104 | R:215 | told to run `lanes gate --branch` and do what it asks |
| REQ-47 | rules :106 | R:215; both field tests | watched again after each landing |
| REQ-48 | rules :106 | R:215; field test 2 | stopped at a check she may not run; the limit of two fixes only by R:215 |
| REQ-49 | rules :102 | R:215 | told to report and change nothing |
| INV-1 | no call approves or merges | R:215; reading; both field tests | holds |
| INV-3 | `CONTRACT_VERSION` 1 | the acceptance suite, its earlier tests unchanged | pass |
| INV-4 | rules :106, "After landing" | R:215 | names are told apart from instructions |
| INV-5 | :134, `allChecks` in `src/github.ts` | W:340 to W:380 | what is not known is in `unread` |
| OKR-1 | nine of #159's messages were such news | none | NOT VERIFIED: the owner counts after the release (REQ-71) |

Claims, and what `status` and `heartbeat` print, do not change: A:76 compares them around a `watch`, and
`test/conflicts.test.ts` and `test/acceptance/conflicts.test.ts` pass unchanged.

Full suite after the last edit to the code: 265 tests, 263 passed, 0 failed, 2 `todo` by design, in six parts side by side.
`npm run typecheck` and `npm run build` are clean.

## Review

Level `medium`: two independent reviewers, one for the code and its contracts, one for the rules and the docs. Both gave
their `Checked:` list. Verdict: clean once the findings below were fixed.

Fixed, code: an answer cut off half way ended the wait, and `status` with it; so did one failed `tickets.py` on a new
main; a lane that took another ticket was told to land that one; a test accepted any end; three statements in the docs.

Fixed, rules: "a headless run" could be read as autonomous mode, so that a lane `start` opened would never watch; after
"Update branch" she would have looked for the failure in the older commit; nothing kept her from running a deploy;
the fix was recorded after the commit, where `close` finds a loose file; no word for a check she cannot run, for
nothing to commit or for exit 4; the `LANES` prompt was garbled.

Not taken into this change:

- A new session in a landed lane, asked to go on with the ticket, may build it again. The claim step did that before
  this change: see below.
- Fixes to a high-risk ticket after landing are not reviewed again: for the owner.

## For the owner

- A high-risk ticket is reviewed once, before it lands. What the lane pushes afterwards, for a conflict or a failed check,
  is not reviewed again. ADR 0013 has it so; `/bmad-code-review` on the pull request covers it by hand.
- `start` does not reopen a landed lane: its claim is refused as `held`. The README's "To reopen a lane" says to run the
  same command again, which holds only before landing. The rules also do not say what a new session in such a lane does,
  and it could start to build the ticket again. Neither is new.
- This repository's lanes run bmad-lanes 1.6.0, which has no `watch`. They get it with the next release's `update`.
