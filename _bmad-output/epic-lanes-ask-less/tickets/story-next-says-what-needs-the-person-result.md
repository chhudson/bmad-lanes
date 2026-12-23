---
title: "Next says what needs the person"
ticket: 4
status: built
interactive: false
review: "medium"
baseline_revision: "ddb39e8200db43a1b9a6138c5bc19bb3a7cf2a3b"
---

# Next says what needs the person: result

`bmad-lanes next` reads the claims, the lanes of this clone, their Claude Code sessions and the open pull
requests. It prints the one item that comes first, with what to do, and how many follow by kind. It changes
nothing. `/lanes:next` gives the same inside Claude Code.

## What changed

- `src/next.ts` (new): the command. `src/bmad-lanes.ts`: its dispatch and help.
- `src/close.ts`, `src/sessions.ts`, `src/clone.ts`, `src/verbs.ts`: what `next` shares with `close` and `start`
  is exported. `close` and `start` do what they did. Their two messages about git's pointer files now end in
  "then run close again" and "then run start again".
- `plugin/skills/next/SKILL.md` (new), `plugin/README.md`.
- `README.md` ("When several lanes run"), `SECURITY.md`, `AGENTS.md`, `CLAUDE.md`, `test/README.md`.
- Tests: `test/next.test.ts` (new), one in `test/plugin.test.ts`. `test/support/lane-world.ts` (new) holds helpers
  moved out of `test/close.test.ts`, whose assertions are unchanged.

`src/contract.ts` is unchanged. The release that carries this is a minor one, as the epic says: a new command.

## Rulings

- Ruling: a session that waits for an answer counts as being on its pull request's failed check, so the lane is not
  also listed as stopped. REQ-63 says "at work". Cost if wrong: that check shows as the lane's work, beside the question.
- Ruling: when the sessions cannot be read, a lane that might have stopped or be finished is listed apart, as one that
  nobody can tell about. Cost if wrong: in Claude Code's sandbox a person has to run the command in a terminal.
- Ruling: a pull request whose conflicts or checks cannot be read is no item. It is named under "Could not read", with
  its link. With a git older than 2.41 that is every pull request.
- Ruling: a pull request missing from GitHub's list is looked for once more before it counts as closed, since it may
  have opened or merged in between.
- Ruling: a failed check on a ticket the lane has gone on from is fixed by hand with `git push`, since `lanes land`
  pushes only the lane's newest claim.
- Ruling: a draft that passes, and a lane whose ticket has merged but which `close` would refuse, are left out, as no
  requirement names them. The README says so.

## Red runs

| Run | Failed with | Then |
| --- | --- | --- |
| 1. All 13 tests, no command | `bmad-lanes has no command "next"` | wrote the command |
| 2. First run of the command | 1 of 13: a project with no lanes was expected to say what it could not read | the test was wrong: with no lanes, no session matters. It has a lane now |
| 3. The skill's test | `ENOENT … plugin/skills/next/SKILL.md` | wrote the skill |
| 4. Review: a stopped lane with an uncommitted edit | told to run `start`, which refused with "uncommitted changes" | says to commit or undo first |
| 5. Review: two pull requests of an initiative dropped from main | exit 1, `not a folder: initiative-shop` | they count as having nothing waiting on them |
| 6. Review: a forged claim | an escape sequence in the command to type | such a claim gives no command now (run 9) |
| 7. Review: a ticket with `hitl` in the ready list | no word of `--human` | said |
| 8. Review: the skill | ran `npx` in the lane's folder | runs it in the main checkout |
| 9. Security review of the commit: a forged claim on a ticket `--loop` | `start a --loop …` as the command to type | a claim whose record does not fit its ref gives no command, and is named under "Could not read" |
| 10. The same review: `.lanes/lanes release` in the lane | a script and an `.npmrc` its agent can write | first ran `lanes release` from the main checkout; see run 11 |
| 11. Security review of that fix: `lanes release` still runs git in the lane | a hook the lane carries runs, where the clone's config names hooks by a relative path | `next` points to `close <lane>`, which runs none and gives the commands that remove the lane. A test runs them |
| 12. The same review: a forged claim that names `main`, or another ticket's branch | an item for it | the check `close` makes of a claim's branch, and no advice to close a lane whose claim was rewritten |

43 mistakes were planted, one at a time, in copies. Two survived at first: a failed check of an older commit, and
running inside a repository a lane's agent made. Both have a test, and all 43 are caught now.

## Facts checked

All on 2026-12-23, with git 2.54.0, Node 26.15.0, npm 11.21.3 and Claude Code 2.1.357 on macOS.

| Fact | Where checked |
| --- | --- |
| `status` is `busy`, `waiting` or `idle`; `waitingFor` comes with `waiting` and has five values; a background session's `state` is `working`, `blocked`, `done`, `failed` or `stopped`, and can be `working` while its process is idle | code.claude.com/docs/en/agent-view, "List sessions as JSON" and "Read session state from a script" |
| In Claude Code's sandbox the list leaves out every live session, this one too | here |
| "Update branch" merges the base into the head branch, and a `pull_request` workflow runs by default when the head branch is updated | docs.github.com, "Keeping your pull request in sync with the base branch" and "Events that trigger workflows" |
| npm in a folder with an `.npmrc` uses the registry that file names | scratch folder |
| `start` refuses a lane with a changed tracked file, and not one with an untracked file | `test/next.test.ts:391` |
| bmad-lanes 1.6.0 answers `next` with `has no command "next"`, exit 1 | `src/bmad-lanes.ts` at the baseline |

Not checked: a real list of sessions outside the sandbox, so the tests use the stub, whose fields follow the page above;
that a session reads `idle` while its `lanes watch` runs in the background, which the README's "for a minute" rests on;
Linux (CI runs the suite there).

## Verification & AC Proof

N is `test/next.test.ts` and P is `test/plugin.test.ts`, by line. Code is `src/next.ts` unless another file is given.

| ID | Implementation | Executed Test / Command | Observed Result |
| --- | --- | --- | --- |
| REQ-50 | `nextLines` :452 | N:123 | ticket, lane, folder, why and what to do |
| REQ-51 | `nextLines` :452 | N:123 | `2 more: 1 pull request to merge, 1 finished lane to close` |
| REQ-52 | `next` :114 | N:123, N:550 | session, merge, stopped, finished |
| REQ-53 | `waiting` :233, `doing` in `src/sessions.ts` | N:123, N:166 | an item with `input needed`, and for each other kind; `blocked` too |
| REQ-54 | `landings` :246 | N:123, N:204, N:244 | an item with its link; none for a draft, a failed or running check, or a conflict |
| REQ-55 | `toMerge` :285 | N:244 | `run "lint" again first` |
| REQ-56 | `toMerge` :285 | N:244 | `no check has run`, and never "passed" |
| REQ-57 | `inOrder` :303, `firstLanded` :320 | N:204, N:231 | the one two tickets wait on, then the one that landed first, though it landed again |
| REQ-58 | `toMerge` :285 | N:244 | `press "Update branch"` first |
| REQ-59 | `stoppedIn` :370 | N:327, N:391 | held and lapsed claims, each with its way back; the printed `start` works |
| REQ-60 | `finished` :404 | N:123 | `npx bmad-lanes@<version> close done`; closed, it is no item any more |
| REQ-61 | `finished` :404 | N:424 | close the session, then the command; nothing while it is busy |
| REQ-62 | `troubled` :330 | N:452 | listed apart as the lane's work |
| REQ-63 | `troubled` :330 | N:452 | a stopped lane when idle, closed, or on another ticket with `--loop` |
| REQ-64 | `troubled` :330 | N:452 | listed apart with that lane's id, for a failed check and a conflict |
| REQ-65 | `landings` :246 | N:244 | listed apart, and not counted |
| REQ-66 | `next` :114 | N:508 | "Nothing waits for you", then 2.1 and 2.2 |
| REQ-67 | `everySession` :170, `readProject` :183 | N:550, N:391 | each named, exit 0, the rest given |
| REQ-68 | `NextResult` | N:123, N:550 | items in order, those apart, and what was not read |
| REQ-69 | `plugin/skills/next/SKILL.md` | P:114; `claude plugin validate --strict plugin` | passes. Not tried: a person typing `/lanes:next` |
| REQ-70 | no call writes | N:123 | branches, worktrees, claims, pull requests and files the same before and after |
| INV-1 | the skill; no call merges | P:114, N:123 | GitHub is only read |
| INV-3 | `src/contract.ts` unchanged | the acceptance suite | pass |
| INV-4 | `quoted` in `src/close.ts`, `sound`, `toSession` | N:647, N:670, P:114 | names in quotes and escaped; no command from a forged claim; a session's own name is not printed |
| INV-5 | `r.unread` | N:550, N:244 | not known is said, never clean, passed or stopped |
| OKR-1 | one place to look | none | NOT VERIFIED: the owner counts after the release (REQ-71) |

Full suite after the last edit to the code: 282 tests, 280 passed, 0 failed, 2 `todo` by design. `npm run typecheck` and
the build are clean.

By hand, as the story's Verify line asks: in a scratch project with a finished lane and an open one, with the stub of
`claude`, `next` named the open lane and then the finished one. After `close alpha`, as it said, it named the tickets
ready to start. On this repository, from this sandbox, it said that it could not see the sessions, exit 0.

## Review

Level `medium`: two independent reviewers, one for the code and its contracts, one for the skill, the docs and the
tests. Both gave their `Checked:` list. Verdict: clean once the findings were fixed. None was rejected.
Automated security reviews of the two commits then had five findings: red runs 9 to 12, and the one under "For the owner".

Fixed besides red runs 4 to 8: a lane whose folder is gone was not named; "never claimed a ticket" could be false; the
README sent people to `close` without a name to learn a reason, and that also removes finished lanes; what it said of
drafts, of checks, of other clones and of an unreachable remote was not exact; two gaps in the tests.

## For the owner

- `start` does not reopen a lane that has a changed tracked file: `claim` refuses first, also in 1.6.0. The README's "To
  reopen a lane whose terminal you closed, run the same command again" fails for a session that ended in the middle of an
  edit. `next` says to commit first. Whether `start` should go on by itself is for a ticket of its own.
- `test/support/proc.ts` failed once with `write ENOTCONN`, in one of five full runs, when a child ended before reading its
  input. It expects only `EPIPE`, and `src/proc.ts` has the same check. 100 reruns, half on the baseline, all passed.
- A security review of the commit noted that a lane reopened by hand for its open pull request runs without the lane's
  sandbox. `next`, the README and `SECURITY.md` say so. `start` could open one on a ticket that is landing; that is a
  change to `start`, and so a ticket of its own.
- `close` tells a person to type `.lanes/lanes release` in a lane, where npx reads the lane's `.npmrc`. `next` no longer does.
- git in a lane runs the lane's own hooks when `core.hooksPath` is relative, as husky sets it (measured with
  `update-ref`). `close` and `next` turn them off where they run git over a lane's files. `lanes` does not, so by reading,
  what `start` and the plugin's hooks run in an existing lane, outside its sandbox, can run them too. Not new.
