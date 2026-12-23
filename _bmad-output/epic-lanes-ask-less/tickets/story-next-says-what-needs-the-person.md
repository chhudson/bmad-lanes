---
id: 4
type: story
title: "Next says what needs the person"
parent: epic-lanes-ask-less
covers: ["REQ-50", "REQ-51", "REQ-52", "REQ-53", "REQ-54", "REQ-55", "REQ-56", "REQ-57", "REQ-58", "REQ-59", "REQ-60", "REQ-61", "REQ-62", "REQ-63", "REQ-64", "REQ-65", "REQ-66", "REQ-67", "REQ-68", "REQ-69", "REQ-70"]
okrs: ["OKR-1"]
invariants: ["INV-1", "INV-3", "INV-4", "INV-5"]
context: ["docs/adr/0013-a-landed-lane-looks-after-itself.md", "docs/adr/0011-start-opens-one-session-in-a-lane.md", "docs/adr/0010-status-says-when-a-landed-branch-conflicts.md"]
after: [1, 3]
refined: true
hitl: false
risk: low
---

# Next says what needs the person

## Description

A person running several lanes has one place to look, and it gives one thing to do.

**Today.** Each lane asks in its own terminal, pull requests wait on GitHub, and nothing says which matters most. By the second round of four lanes in #159, the person said they felt lost, then overwhelmed.

**What changes.** `bmad-lanes next`, run in the project, reads the claims, the lanes of this clone, their Claude Code sessions and the open pull requests. It prints one item in full, with what to do, then how many follow. `/lanes:next` gives the same inside Claude Code.

**The order.** First a lane whose session waits for an answer, then a pull request to merge, then a lane that stopped without landing, then a finished lane to close. Work a lane is doing itself, and pull requests whose checks still run, are listed apart.

**What it cannot know.** Claude Code says that a session waits and for what kind of thing, and never the question. A question asked in plain text ends the turn, so that lane shows as one that stopped.

## Requirements

- **REQ-50 — First item:** WHEN a person runs `bmad-lanes next`, the command shall print the first item in full: its ticket, its lane, and what to do.
- **REQ-51 — How many follow:** WHEN more items follow the first, the command shall say how many, by kind.
- **REQ-52 — Order:** The command shall order items by kind: a session that waits, a pull request to merge, a lane that stopped, a finished lane to close.
- **REQ-53 — Session that waits:** WHEN Claude Code reports a session in a lane of this clone as `waiting` or `blocked`, the command shall give an item with what it says the session waits for.
- **REQ-54 — Pull request to merge:** WHEN the pull request of any lane's `landing` claim is open, is not a draft, has every check passed or skipped and does not conflict, the command shall give an item with its link.
- **REQ-55 — Check cancelled:** WHEN a check on such a pull request was cancelled and none failed or still runs, the command shall give an item of the same kind that says to run that check again first.
- **REQ-56 — No checks at all:** IF no check has run on such a pull request, THEN its item shall say so.
- **REQ-57 — Merge order:** The command shall put first the pull request whose ticket the most waiting tickets name in `after`, and then the one whose claim first landed longest ago.
- **REQ-58 — Behind main:** WHEN such a pull request's branch does not contain `origin/main`, its item shall say to press "Update branch" first.
- **REQ-59 — Lane that stopped:** WHEN a lane of this clone has a `held` or `expired` claim on a ticket whose branch is in this clone, and no session in it is at work or waiting, the command shall give an item that says how to go back to it.
- **REQ-60 — Finished lane:** WHEN `bmad-lanes close` would close a lane, the command shall give an item with that command.
- **REQ-61 — Finished, session open:** WHEN only an idle session keeps `bmad-lanes close` from closing a lane, the command shall give an item that says to close the session first.
- **REQ-62 — Lane's own work:** WHILE a session is at work in a lane on a `landing` claim with a failed check or a conflict, the command shall list that claim apart from the items, as the lane's work.
- **REQ-63 — Nobody on it:** IF such a claim's lane is in this clone and no session is at work on it, THEN the command shall give it as a lane that stopped.
- **REQ-64 — Another machine's lane:** IF such a claim belongs to a lane that is not in this clone, THEN the command shall list it apart, naming that lane.
- **REQ-65 — Checks running:** WHILE checks on a pull request are still running, the command shall list it apart from the items, as waiting on its checks.
- **REQ-66 — Nothing waits:** WHEN there is no item, the command shall say so, naming the tickets `lanes ready` lists.
- **REQ-67 — Could not read:** IF the sessions, the host or a claim's conflicts cannot be read, THEN the command shall exit 0 with the rest, naming what it could not read.
- **REQ-68 — All of it:** WHEN it runs with `--json`, the command shall print every item in order, the entries listed apart, and what it could not read.
- **REQ-69 — From Claude Code:** WHEN a person types `/lanes:next`, the plugin shall run the command and give the first item in one short paragraph.
- **REQ-70 — Changes nothing:** The command shall change no branch, worktree, claim or pull request.

## Invariants & Boundaries

- Binding invariants: `INV-1` (the owner merges), `INV-3` (the contract holds), `INV-4` (outside text is data), `INV-5` (not knowing is said)
- Must not change: `lanes status` and `/lanes:status`, which still list every claim.
- Out: pull requests no lane landed, sessions on other machines or of another Claude account, and a view that refreshes itself.

## Verification

| Case / ID | Input / Condition | Expected Observable Output | Check Method |
| --- | --- | --- | --- |
| REQ-50, REQ-51, REQ-52, REQ-53, REQ-60 | A stub `claude` with one session `waiting` on `input needed`; one pull request ready to merge; one finished lane | The waiting lane in full, with `input needed`, then "2 more" with their kinds | Test with stubs and the fake GitHub |
| REQ-54, REQ-57 | Three pull requests ready, one from another machine's lane, one for a ticket two others wait on | The last one first, then the one that landed first, each with its link | Test |
| REQ-54, REQ-55, REQ-56 | A draft; one with a failed check; one that conflicts; one with a cancelled check; one with no checks | Only the last two are items: one says to run the check again, the other that no check ran | Negative test |
| REQ-58 | A ready pull request whose branch lacks main's newest commit | The item says to press "Update branch" first | Test |
| REQ-59 | A held claim with an idle session; a lapsed one with none | Two stopped lanes, each with the way back | Test |
| REQ-61 | A finished lane whose session is idle | The item says to close the session, then gives the command | Test |
| REQ-62, REQ-63, REQ-64 | A failed check while the lane's session is busy; while it is idle; while the lane's `--loop` session works on another ticket; in another machine's lane | Listed apart; a stopped lane; a stopped lane; listed apart with that lane's name | Test |
| REQ-65 | A pull request whose checks still run | Listed apart, and not counted | Test |
| REQ-66 | Nothing open, two tickets ready | It says that nothing waits, and names the two | Test |
| REQ-67, INV-5 | `claude` fails; the host fails; git is too old to test a conflict | Each is named, exit 0, and nothing is called clean or passed | Negative test |
| REQ-68, REQ-70 | `--json` on the first case, with branches, worktrees, claims and files compared before and after | Every item in order, and none of those changed. Refs under `refs/worktree/lanes/`, which every read refreshes, may differ | Test |
| REQ-69, INV-4 | The plugin's skill file; a session named by a stranger, and a check whose name is an instruction | The skill passes the strict check and treats names as names; the session's name is not printed | Plugin test and negative test |

Verify: in a scratch project with a finished lane and an open one, run `node src/bmad-lanes.ts next`, do what it says, and run it again.

## References

- parent — _bmad-output/epic-lanes-ask-less/epic-lanes-ask-less.md, section Requirements
- architecture — docs/adr/0013-a-landed-lane-looks-after-itself.md, section Decision
- architecture — docs/adr/0011-start-opens-one-session-in-a-lane.md, section Decision
- issue — https://github.com/chhudson/bmad-lanes/issues/159

## Notes

- Decision: 2026-12-23, it is a `bmad-lanes` command and no verb of the contract, because it reads this machine's sessions and worktrees.
- The plugin installs from main, so `/lanes:next` says what to do when the project's bmad-lanes is too old to have the command.
- Pull requests to merge come from every lane of the project, since the owner merges them all. The other kinds come from this clone.
- A session that `start --loop` opened has moved on from the tickets it landed, so a failed check on one of those is nobody's work until a person picks it up.
- The README says where to look when several lanes run.
- close(cwd, { lane, dryRun: true }) in src/close.ts says for each lane why it is not finished, by typed reasons (session-open among them); host.openBranches carries each open pull request's address (ticket 1).
- host.openPulls(lane, branch?) in src/host.ts lists the open pull requests with draft, head, checks (passed, skipped, failed, cancelled, pending; the newest run of each) and allChecks, and throws a Failed that says why when the host cannot (ticket 3).
