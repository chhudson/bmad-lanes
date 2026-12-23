---
title: "Close takes a finished lane down"
ticket: 1
status: built
interactive: false
review: "high"
baseline_revision: "db9164c10cd169c683040ed74aa74d16054468d5"
---

# Close takes a finished lane down: result

`bmad-lanes close [<lane>]`, run in the main checkout, takes a finished lane down: its worktree, the
branch of each ticket it landed, here and on origin, and the cache `start` made for it. When something
would be lost it refuses with exit 3, says what would settle it, and gives the commands to remove the lane
by hand. Without a name it closes every finished lane and says why the others stay.

## What changed

- `src/close.ts` (new): the command. `src/bmad-lanes.ts`: its arguments, output and help.
- `src/clone.ts` (new): the checks of git's pointer files, moved out of `src/start.ts` so that both commands
  make them. `real`, `laneCacheOf` and `TICKET` moved to `src/lane.ts`, and the words for a running session
  to `src/sessions.ts`. `start` keeps its checks, their order and its messages.
- `src/host.ts`, `src/github.ts`: the list of open pull requests carries each one's address, and still works
  after a repository was renamed (below). `src/verbs.ts`: `worktrees` also gives the commit and the lock,
  and `landedOnMain` the epic.
- `test/close.test.ts` (new, 26 tests), `test/support/fake-github.ts`.
- `README.md`, `SECURITY.md`, `test/README.md`, `AGENTS.md`, `CLAUDE.md`.

`src/contract.ts` is unchanged. The release that carries this is a minor one, as the epic says.

## Rulings

- Ruling: only a branch that is in this clone is deleted on origin. Two clones on one machine can each
  have a lane of the same name, so the lane's id alone is weak evidence. Cost if wrong: a merged branch
  stays on origin; `close` names it, with the command that deletes it.
- Ruling: a claim must name its ticket's own branch, `<epic>/<id>-...` with the epic main's plan gives.
  Anyone who can push can write a claim, and without this check one that named `release` made `close`
  delete `release`. Cost if wrong: after an epic is renamed, its lanes are removed by hand.
- Ruling: `close` also refuses a lane that is locked, whose branch is in use in another checkout, or in
  which a rebase, merge, cherry-pick or revert is stopped. No requirement names these; INV-2 needs the last.
- Ruling: with no `claude` on PATH, `close` refuses if `start` made a cache for the lane, since Claude Code
  was there then. Otherwise it closes, as the table asks, and says it did not look. Cost if wrong: a person who
  has uninstalled Claude Code removes that lane by hand.
- Ruling: a list of sessions that lacks the session `close` runs in is no list (REQ-18, INV-5).
- Ruling: without a name, the commands for removing a lane by hand are in `--json` only, and the text says
  how to get them. Several lanes at work, each with a `--force` line, invite a mistake.
- Ruling: `core.fileMode=false` is respected, so a changed mode bit alone does not count as a loose file.

## Red runs

| Run | Failed with | Then |
| --- | --- | --- |
| 1. All tests, no command | `bmad-lanes has no command "close"` | wrote the command without its checks |
| 2. The command without its checks | each refusal test: exit 0 and the lane gone. A claim naming `release` deleted it here and on origin | wrote the checks |
| 3. A session list that lacks the caller's own session | exit 0, the lane closed | `sessionsIn(..., { whole: true })` |
| 4. What a failure says | ignored files "went" though nothing had; what is gone not named | reworded |
| 5. First review | six tests, such as `a file in the folder of a submodule that is not there: exit 0` | fixed |
| 6. Gap sweep | five tests, such as `the branch is being rebased in the main checkout: exit 0` | fixed |
| 7. Security review of the commit | `.husky/_/post-index-change in a`: a hook the lane carried ran, twice | hooks and file system monitor off |

Two mistakes were in the tests: an edit within the second in which git had read the file (git compares
change times by the second), and a branch name that clashed with another.

25 mistakes were planted in the code, one at a time, in copies. One survived at first (a landed claim excusing
a HEAD on any branch) and got a test. All 25 are caught now.

## Facts checked

All on 2026-12-23, with git 2.54.0, Node 26.15.0 and Claude Code 2.1.357 on macOS.

| Fact | Where checked |
| --- | --- |
| `git worktree remove`, exit 0, deletes edits under `skip-worktree` and `assume-unchanged`, a worktree in an ignored folder, files in an uninitialised submodule's folder, a repository in a tracked folder, and a stopped rebase's autostash | scratch repositories |
| It refuses an initialised submodule, also after `git submodule deinit`, and a locked worktree | scratch repositories |
| When it cannot delete a file, it still drops its record of the worktree | scratch repository |
| `update-ref -d <ref> <old>` deletes only at that commit; without `--no-deref` it deletes a symbolic ref's target | `git-update-ref(1)`; scratch repository |
| `--ignored=matching` gives an ignored folder as one entry; `--ignore-submodules=dirty` starts no git inside a submodule | `git-status(1)`; a planted `core.fsmonitor` that did not run |
| A relative `core.hooksPath` is taken from the folder git works in, and `-c core.hooksPath=/dev/null` turns hooks off, also in the `git status` that `git worktree remove` starts | `git-config(1)`; the test |
| `push --force-with-lease=<ref>:<commit>` refuses to delete a branch that has moved | scratch repository |
| In Claude Code's sandbox `claude agents --json` exits 0 and leaves out every live session | here: this session was not in it |
| Claude Code sets `CLAUDE_PID` to its own process id in the commands it runs | code.claude.com/docs/en/env-vars |
| Under a renamed repository's old name GitHub redirects and answers with the new `full_name` | one public request to api.github.com |

Not checked: Linux (CI runs the suite there); that a real, unsandboxed `claude agents --json` always lists the session
`CLAUDE_PID` names (if it does not, `close` refuses); what GitHub does to a pull request whose base is a deleted
lane branch.

## Verification & AC Proof

Tests are in `test/close.test.ts`, named by line; code is `src/close.ts` unless another file is given.

| ID | Implementation | Executed Test / Command | Observed Result |
| --- | --- | --- | --- |
| REQ-01 | `takeDown` :636 | :172 | worktree gone, exit 0 |
| REQ-02 | `takeDown` :636 | :172, :247 | both tickets' branches gone here |
| REQ-03 | `deleteOnOrigin` :686 | :172, :247 | gone from origin; one already gone is no error |
| REQ-04 | `laneCacheOf`, `src/lane.ts` | :172 | that lane's cache gone, another's kept |
| REQ-05 | `closeLanes` :180 | :263, :701 | the finished one closed, also beside one git cannot read |
| REQ-06 | `closingLines` :741 | :217, :263 | each other lane with its reason |
| REQ-07 | `closeLanes` :180 | :263 | worktrees outside, or deeper, neither closed nor listed |
| REQ-08 | `giveClaims` :249 | :290 | closed; claims under the machine's old name count |
| REQ-09 | `checkCommits` :481 | :319, :363 | exit 3 with the branch, for each case of the table |
| REQ-10 | `checkClaims` :421 | :401 | exit 3 with the ticket; closed once its branch is deleted here |
| REQ-11 | `checkClaims` :421 | :416 | held, landing, expired and reverted refused; an old one without a branch here does not count |
| REQ-12 | `filesNotCommitted` :543 | :438, :921 | exit 3 with the files, also when settings, index flags or a submodule hide them |
| REQ-13 | `checkWorktrees` :357 | :520 | exit 3, the inner one named and intact |
| REQ-14 | `checkClaims` :421 | :552 | exit 3 with the pull request's address |
| REQ-15 | `closeOne` :287 | :552 | closed; origin's branch left, and said |
| REQ-16 | `closingLines` :741 | every refusal, by the helper `refuses` | what settles it, and `git worktree remove` by hand |
| REQ-17 | `checkSessions` :608 | :607 | exit 3 with name, process, state and start |
| REQ-18 | `checkSessions` :608 | :607; the dry run below | exit 3, "could not check" |
| REQ-19 | `filesNotCommitted` :543 | :172 | `node_modules/` and `app/debug.log` listed |
| REQ-20 | `movedOnOrigin` :631 | :644 | closed; origin's branch left, and said |
| REQ-21 | `takeDown` :636 | :663, :718 | exit 1 with what is gone, what is left and git's words |
| REQ-22 | `checkedClone`, `src/clone.ts` | :807 | refused, and a recording git was never run |
| REQ-23 | `closeLanes` :180, `onOrigin` :274 | :839 | exit 4, nothing removed, also when origin drops out between two reads |
| REQ-24 | `mainCheckoutAround`, `src/clone.ts` | :839 | exit 1 with the main checkout's path |
| REQ-25 | `closeLanes` :180 | :839 | exit 1 with the lanes there are |
| REQ-26 | `closeOne` :287 | :172 | the same list, nothing removed |
| INV-1 | no call approves or merges | reading | holds |
| INV-2 | the checks above, and compare-and-delete on each branch | :319 to :520, :765, :921, :1012 | nothing lost, also when a lane changes while `close` runs |
| INV-3 | `src/contract.ts` unchanged | the acceptance suite | pass |
| INV-5 | `Shared.openKnown`, `trouble`, `sessionsIn` | :552, :607, :839 | not knowing is said, never read as clean |
| OKR-1 | the three "Can I close this session?" messages of #159 have a command | none | NOT VERIFIED: the owner counts after the release (REQ-71) |

Full suite after the last edit: 234 passed, 0 failed, 2 `todo` by design (236 tests, run in three parts side by side). `npm run typecheck` is clean.

By hand, as the story's Verify line asks: a scratch project with a bare remote, one lane landed and
squash-merged, another building. `close` took the first down and named the other;
`git worktree list` and `git ls-remote origin` agreed.

On this repository's real lanes, with `--dry-run`, as the notes ask: it listed the two finished lanes, those of
#144 and #165, whose files main has changed since. By hand, both stood at the head of their pull request
with nothing loose, and origin had neither branch. Run from this session's sandbox, it refused, because it
could not see the sessions. No real lane was closed.

## Review

Level `high`: four independent reviewers, then one fresh gap sweep over the whole result after the fixes.
All five gave their `Checked:` list. Verdict: clean once the findings below were fixed.

Fixed after the first review: files in an uninitialised submodule's folder and a stopped rebase's autostash
were deleted unseen; a claim or commit made while `close` ran was missed; `claude` missing from PATH read as
"no session"; one unreadable lane stopped the rest; a locked worktree was called finished; a claim could
name another epic's branch; a renamed GitHub repository read as having no open pull requests; and gaps in the tests.

Fixed after the sweep: advice to `reset --hard`, which would have thrown away an uncommitted edit (now
`--keep`); wrong advice for submodules; a branch another checkout is rebasing; three false statements.

Fixed after landing, from an automated security review of the commit: where the clone's config names hooks or a
file system monitor by a relative path, as husky does, `close` ran the lane's copy of them outside its sandbox.

Rejected, each as the ticket has it:

- A lane still `landing` closes once its branch is deleted here: REQ-08 and REQ-11 count only tickets whose
  branch is in this clone. No work is lost, as origin has the branch.
- A ticket put on main another way, after its pull request was closed unmerged, counts as landed at the commit its claim
  records: REQ-09 and INV-2 say so. `SECURITY.md` now says it too.
- A session under another Claude account is not seen: ADR 0011 and ADR 0013 accept that. `close` now says which
  account it asked.
- A repository inside a folder git ignores goes with it: INV-2 excepts ignored files. `SECURITY.md` says it.

## For the owner

- `start` has the same blind spot in Claude Code's sandbox: `/lanes:start` from a sandboxed session would not see
  a session that is open in the lane. The story says not to change `start`; the check is one option away
  (`{ whole: true }`).
