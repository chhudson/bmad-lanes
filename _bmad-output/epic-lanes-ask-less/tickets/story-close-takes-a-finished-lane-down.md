---
id: 1
type: story
title: "Close takes a finished lane down"
parent: epic-lanes-ask-less
covers: ["REQ-01", "REQ-02", "REQ-03", "REQ-04", "REQ-05", "REQ-06", "REQ-07", "REQ-08", "REQ-09", "REQ-10", "REQ-11", "REQ-12", "REQ-13", "REQ-14", "REQ-15", "REQ-16", "REQ-17", "REQ-18", "REQ-19", "REQ-20", "REQ-21", "REQ-22", "REQ-23", "REQ-24", "REQ-25", "REQ-26"]
okrs: ["OKR-1"]
invariants: ["INV-1", "INV-2", "INV-3", "INV-5"]
context: ["docs/adr/0013-a-landed-lane-looks-after-itself.md", "docs/adr/0011-start-opens-one-session-in-a-lane.md", "SECURITY.md"]
after: []
refined: true
hitl: false
risk: high
---

# Close takes a finished lane down

## Description

A person can take a finished lane down with one command, and be sure nothing is lost.

**Today.** A lane is a git worktree. Once its pull request has merged, the person checks by hand that it merged and that the worktree is clean, then removes the worktree and two branches. Three of the 45 messages counted in #159 were "Can I close this session?". Each lane also leaves an npm and uv cache behind, which nothing removes.

**What changes.** `bmad-lanes close <lane>`, run in the main checkout, checks that the lane is finished and removes all of it. Without a name it does that for every finished lane, and says why it leaves the others.

**What finished means.** Every ticket the lane still claims has landed on main. Neither the lane nor any branch that would go with it has a commit beyond the one that landed. There is no loose file, and no Claude Code session open in it. `lanes land` records the commit it pushed in the claim, and that is what a branch is compared with. Merging the branch into main and looking for a difference gives a wrong answer once main has moved on (ADR 0013).

## Requirements

- **REQ-01 — Worktree:** WHEN a person runs `bmad-lanes close <lane>` on a finished lane, the command shall remove that lane's worktree.
- **REQ-02 — Branches here:** WHEN it closes a lane, the command shall delete from this clone the branch of each ticket that lane landed.
- **REQ-03 — Branches on origin:** WHEN it closes a lane, the command shall delete from origin each of those branches that is still at the commit its claim records.
- **REQ-04 — Cache:** WHEN it closes a lane, the command shall delete the cache folder `start` made for that lane.
- **REQ-05 — All finished lanes:** WHEN it runs without a lane's name, the command shall close every finished lane of this clone.
- **REQ-06 — Reason for the rest:** WHEN it runs without a lane's name, the command shall print, for each lane it leaves, why it is not finished.
- **REQ-07 — Lanes only:** The command shall treat as lanes only the worktrees git records directly under the main checkout's `.lanes/worktrees/`.
- **REQ-08 — Never claimed:** WHEN the lane has no claim on a ticket whose branch is in this clone, and its commit is on `origin/main`, the command shall treat that lane as finished.
- **REQ-09 — Unlanded commit:** IF the lane's HEAD, or a branch the command would delete, has a commit that is neither on `origin/main` nor in the commit the lane's landed claim on that branch records, THEN the command shall refuse with exit 3, naming the branch.
- **REQ-10 — Landing not recorded:** IF a landed claim of the lane, on a ticket whose branch is in this clone, records no commit, THEN the command shall refuse with exit 3, naming the ticket.
- **REQ-11 — Open claim:** IF a claim of the lane, on a ticket whose branch is in this clone, is `held`, `landing` or `expired`, THEN the command shall refuse with exit 3, naming the ticket with its state.
- **REQ-12 — Loose files:** IF the worktree has an uncommitted or untracked file, whatever git's settings or index flags hide, THEN the command shall refuse with exit 3, listing those files.
- **REQ-13 — Worktree inside:** IF another worktree git records lies inside the lane's, THEN the command shall refuse with exit 3, naming it.
- **REQ-14 — Pull request open:** IF the pull request of a branch the command would delete is still open, THEN the command shall refuse with exit 3, naming that pull request.
- **REQ-15 — Host cannot say:** IF the host cannot list its open pull requests, THEN the command shall leave the lane's branches on origin, saying so.
- **REQ-16 — Way out:** WHEN it refuses to close a lane, the command shall say what would make the lane finished and how to remove it by hand.
- **REQ-17 — Session open:** IF a Claude Code session runs in the lane, THEN the command shall refuse with exit 3, describing that session as `start` does.
- **REQ-18 — Sessions unknown:** IF Claude Code is installed but cannot list its sessions, THEN the command shall refuse with exit 3, saying that it could not check.
- **REQ-19 — Ignored files:** WHEN it closes a lane, the command shall list the files and folders git ignores that went with the worktree.
- **REQ-20 — Origin's branch moved:** IF origin's copy of a landed branch is at another commit than its claim records, THEN the command shall leave that branch, saying so.
- **REQ-21 — Part of it fails:** IF a removal fails, THEN the command shall exit 1, naming what is gone, what is left and git's reason.
- **REQ-22 — Pointer files first:** The command shall make the checks `start` makes on git's pointer files before it runs git.
- **REQ-23 — Origin unreachable:** IF origin cannot be reached, THEN the command shall exit 4 with nothing removed.
- **REQ-24 — Wrong place:** IF it runs inside a lane's worktree, THEN the command shall exit 1, saying to run it in the main checkout.
- **REQ-25 — No such lane:** IF no lane has the name given, THEN the command shall exit 1, listing the lanes there are.
- **REQ-26 — Dry run:** WHEN it runs with `--dry-run`, the command shall print what it would remove and remove nothing.

## Invariants & Boundaries

- Binding invariants: `INV-1` (the owner merges), `INV-2` (no work is lost), `INV-3` (the contract holds), `INV-5` (not knowing is said)
- Must not change: what `lane` and `start` do, and the claim refs on origin, which hold the history `lanes events` prints.
- Must not use: `git worktree remove --force`.
- Out: caches of lanes that are already gone, worktrees outside `.lanes/worktrees/`, a `--force` option, and a plugin skill for `close`.

## Verification

| Case / ID | Input / Condition | Expected Observable Output | Check Method |
| --- | --- | --- | --- |
| REQ-01, REQ-02, REQ-03, REQ-04, REQ-19 | A lane landed its ticket and the pull request was squash-merged; main then changed the same lines | Worktree, local branch, origin's branch and cache folder are gone; `node_modules/` is listed; exit 0 | Test with a bare remote |
| REQ-02, REQ-03 | One lane landed two tickets, one after the other; origin had already deleted one branch | Both branches are gone here, and the other on origin | Test |
| REQ-05, REQ-06 | One finished lane, one building, one waiting for review | The first is closed; the other two are named with their reasons; exit 0 | Test |
| REQ-07 | A clean worktree at main outside `.lanes/worktrees/` | It is neither closed nor listed | Negative test |
| REQ-08 | A lane just made; the same after this machine's name changed | It is closed; a lane whose claims were made under the old name still counts them | Test |
| REQ-09, INV-2 | A finished lane with one more commit; a late fix on its first ticket's branch after it landed a second; a lane still on the branch of a ticket it released, with a commit; main merged in after landing and not landed again; a ticket another lane took over | Exit 3 for each, the branch is named, everything is still there | Negative test |
| REQ-10, REQ-16 | A pull request opened and merged by hand while the claim was `held`; the same ticket after its branch was deleted here | Exit 3, with the ticket and the way to remove the lane by hand; closed | Negative test |
| REQ-11 | Claims that are held, landing, lapsed, and landed then reverted; an old lapsed claim whose branch is not in this clone | Exit 3 with the ticket and its state for the first four; the last does not count | Negative test |
| REQ-12 | A changed file; an untracked file; an untracked file under `status.showUntrackedFiles=no`; an edit to a file marked `skip-worktree`, and to one marked `assume-unchanged` | Exit 3, the files are listed, all still there | Negative test |
| REQ-13 | A worktree in the ignored folder `.claude/worktrees/x` of the lane, with an edited file | Exit 3, the inner worktree is named, both still there | Negative test |
| REQ-14, REQ-15 | The ticket landed from another branch while this one's pull request is open; the host does not answer | Exit 3 with the pull request; closed, with origin's branch left and named | Test with the fake GitHub |
| REQ-17, REQ-18 | A stub `claude` that lists a session in the lane; one that fails; none installed | Exit 3 with the session; exit 3; closed | Test with stubs |
| REQ-20 | "Update branch" was pressed before the merge, so origin's branch is one commit ahead | The lane is closed, origin's branch stays, and the output says so | Test |
| REQ-21 | A worktree with an initialised submodule, which git will not remove | Exit 1, git's reason, and the branches and cache still there | Negative test |
| REQ-22 | The lane's `.git` file points at another repository | Refused before git runs, as `start` refuses it | Negative test |
| REQ-23, REQ-24, REQ-25 | Origin cannot be reached; run inside the lane; a name no lane has | Exit 4; exit 1 with the main checkout's path; exit 1 with the lanes there are | Negative test |
| REQ-26 | `--dry-run` on the first case | The same list, and nothing removed | Test |

Verify: in a scratch project with a bare remote, land and squash-merge one lane, leave another building, run `node src/bmad-lanes.ts close`, and look at `git worktree list` and `git ls-remote origin`.

## References

- parent — _bmad-output/epic-lanes-ask-less/epic-lanes-ask-less.md, section Requirements
- architecture — docs/adr/0013-a-landed-lane-looks-after-itself.md, section Decision
- architecture — docs/adr/0011-start-opens-one-session-in-a-lane.md, section Decision
- issue — https://github.com/chhudson/bmad-lanes/issues/159

## Notes

- Decision: 2026-12-23, the owner put this story first: it is small and useful without the others.
- Decision: 2026-12-23, review this ticket at level `high`. A mistake here deletes work.
- A claim is the lane's when its current record names the lane, or this worktree wrote it, as `lanes claim` matches them. A ticket that another lane took over is that lane's, and commits left on its branch here count as unlanded.
- The worktree goes first, so that when git refuses it nothing else has gone. After a squash merge git calls the branches unmerged, so its own check on deleting a branch cannot be used; the comparison above replaces it. Delete each branch only while it is still at the commit that was compared.
- With `LANES_HOST=none` there are no pull requests, so none is open.
- A check beyond the criteria: before landing, run `close --dry-run` on a real finished lane whose files main has changed since, and compare its list with `git worktree list` and `git ls-remote origin` by hand.
- The README's section on lanes, SECURITY.md's account of what bmad-lanes writes and deletes, and the command's help text describe `close`.
