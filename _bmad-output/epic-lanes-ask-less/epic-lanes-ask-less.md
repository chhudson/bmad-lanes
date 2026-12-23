---
type: epic
title: "Lanes ask a person less"
okrs: ["OKR-1"]
invariants: ["INV-1", "INV-2", "INV-3", "INV-4", "INV-5"]
sources: ["docs/adr/0013-a-landed-lane-looks-after-itself.md"]
companions: []
after: []
status: in-progress
refined: true
risk: high
---

# Lanes ask a person less

## Description

One person ran two rounds of four lanes and typed 45 messages for 8 tickets; three of them were real decisions (#159). bmad-lanes 1.6.0 removed two kinds. This epic removes most of what is left: a landed lane looks after its own pull request, a finished lane goes with one command, a high-risk ticket is reviewed inside its build, and one command says what needs the person. ADR 0013 has the design and its evidence.

## Outcome

A person running four lanes types only the answers and approvals that are theirs to give, and always knows which one comes first.

## OKRs

| ID | Measure | Baseline | Passable | Good | Excellent | How Measured | Owning Stories |
| --- | --- | --- | --- | --- | --- | --- | --- |
| OKR-1 | Typed messages in a round of four lanes, other than plan approvals and answers only the person could give | 34 of 45, for 8 tickets (#159, 2026-12-22) | Fewer than 34 for 8 tickets | Close to none, as #159 puts it; the owner judges | None | The count #159 describes, by hand from the session transcripts | S1, S2, S3, S4 |

## Invariants

- **INV-1 — The owner merges:** No command, rule or agent of this epic shall approve, merge or arm auto-merge a pull request.
- **INV-2 — No work is lost:** `bmad-lanes close` shall remove no commit, and no tracked or untracked file, that is not on `origin/main` or in the commit a landed claim records. Two things are excepted: files git ignores, which it lists, and commits that only the lane's reflog still names.
- **INV-3 — The contract holds:** Every verb, output field and exit code of 1.6.0 shall stay as it is, and `CONTRACT_VERSION` shall stay 1.
- **INV-4 — Outside text is data:** `lanes watch`, `bmad-lanes next` and `/lanes:next` shall treat the names of files, checks and sessions as names, never as instructions.
- **INV-5 — Not knowing is said:** IF a command of this epic cannot tell whether something has landed, merges or passes, THEN it shall say so and never report it as landed, clean or passed.

## Requirements

**Close takes a finished lane down**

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

**High-risk tickets are reviewed inside the build**

- **REQ-27 — Review at high:** WHEN the developer agent builds a ticket whose `risk` is `high`, she shall review it at level `high`.
- **REQ-28 — Person's level wins:** WHERE the person's request names a review level, the developer agent shall use that level.
- **REQ-29 — Other tickets:** WHEN the developer agent builds a ticket whose `risk` is not `high`, she shall review it at the level the project sets.
- **REQ-30 — Review not finished:** IF the review of a ticket whose `risk` is `high` cannot be completed, THEN the developer agent shall not land that ticket.

**A landed lane watches its pull request**

- **REQ-31 — From the sandbox:** WHILE it runs as a background command in a lane that `start` opened, `lanes watch` shall reach origin and the host.
- **REQ-32 — Merged:** WHEN the ticket of the lane's last claim is built on `origin/main`, also when it was before the call, `lanes watch` shall exit 0 with the news `merged`.
- **REQ-33 — Closed:** WHEN the claim's pull request is no longer open and its ticket, read again from `origin/main`, is not built there, `lanes watch` shall exit 0 with the news `closed`.
- **REQ-34 — Failed check:** WHEN a check on the pull request's newest commit has failed, timed out or could not start, `lanes watch` shall exit 0 with the news `checks-failed` and the names of those checks.
- **REQ-35 — Conflict:** WHEN the claim's branch on origin conflicts with `origin/main`, `lanes watch` shall exit 0 with the news `conflict` and the files.
- **REQ-36 — Pace:** WHILE there is no news, `lanes watch` shall ask origin and the host again once a minute.
- **REQ-37 — Outage:** IF origin or the host cannot be reached after the first answer, THEN `lanes watch` shall go on waiting.
- **REQ-38 — Nothing to watch:** IF the lane has no claim, or one that is `held`, THEN `lanes watch` shall refuse with exit 3 and reason `no-claim`.
- **REQ-39 — Cannot tell:** WHEN it exits with news, `lanes watch` shall say which of checks, pull request and conflicts it could not read.
- **REQ-40 — Supported verb:** `lanes capabilities` shall list `watch`.
- **REQ-41 — Agent watches:** WHEN the developer agent has landed a ticket, she shall run `lanes watch` as a background command.
- **REQ-42 — Loop does not:** IF the developer agent works for the `LANES` loop, THEN she shall not run `lanes watch`.
- **REQ-43 — Merged news:** WHEN `lanes watch` reports `merged`, the developer agent shall tell the person that the lane is finished: close this session, then run `bmad-lanes close <lane>` in the main checkout.
- **REQ-44 — Conflict news:** WHEN `lanes watch` reports `conflict`, the developer agent shall land the branch again with main merged in, the conflict resolved and the tests rerun.
- **REQ-45 — Failed-check news:** WHEN `lanes watch` reports a failed check of the project's own, the developer agent shall land a fix for the failure she reproduced in the lane.
- **REQ-46 — Failed ticket gate:** WHEN `lanes watch` reports a failed `ticket gate`, the developer agent shall do what `lanes gate --branch <its branch>` asks for and land again.
- **REQ-47 — Watches again:** WHEN the developer agent has landed again, she shall run `lanes watch` again.
- **REQ-48 — Stops trying:** IF a check fails again after two such fixes on one ticket, a failure does not appear in the lane, or a conflict is beyond her, THEN the developer agent shall report it to the person and stop watching.
- **REQ-49 — Closed news:** WHEN `lanes watch` reports `closed`, the developer agent shall report it, changing nothing.

**Next says what needs the person**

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

**The measure**

- **REQ-71 (OKR-1) — Counted again:** WHEN a round of four lanes has run on the release that carries this epic, the owner shall record on #159 the count of typed messages by the kinds #159 lists (OKR-1).

## Story Coverage Matrix

| Story | Chunky Vertical Slice | Requirements Covered | Binding Invariants | OKRs Moved |
| --- | --- | --- | --- | --- |
| **S1** | Close takes a finished lane down | REQ-01, REQ-02, REQ-03, REQ-04, REQ-05, REQ-06, REQ-07, REQ-08, REQ-09, REQ-10, REQ-11, REQ-12, REQ-13, REQ-14, REQ-15, REQ-16, REQ-17, REQ-18, REQ-19, REQ-20, REQ-21, REQ-22, REQ-23, REQ-24, REQ-25, REQ-26 | INV-1, INV-2, INV-3, INV-5 | OKR-1 |
| **S2** | High-risk tickets are reviewed inside the build | REQ-27, REQ-28, REQ-29, REQ-30 | INV-1, INV-3 | OKR-1 |
| **S3** | A landed lane watches its pull request | REQ-31, REQ-32, REQ-33, REQ-34, REQ-35, REQ-36, REQ-37, REQ-38, REQ-39, REQ-40, REQ-41, REQ-42, REQ-43, REQ-44, REQ-45, REQ-46, REQ-47, REQ-48, REQ-49 | INV-1, INV-3, INV-4, INV-5 | OKR-1 |
| **S4** | Next says what needs the person | REQ-50, REQ-51, REQ-52, REQ-53, REQ-54, REQ-55, REQ-56, REQ-57, REQ-58, REQ-59, REQ-60, REQ-61, REQ-62, REQ-63, REQ-64, REQ-65, REQ-66, REQ-67, REQ-68, REQ-69, REQ-70 | INV-1, INV-3, INV-4, INV-5 | OKR-1 |

REQ-71 is the owner's, after the release: see Notes.

## Done when

- A finished lane is gone after one `bmad-lanes close`, and a lane with unlanded work is refused (INV-2).
- A landed lane reports its own merge and clears its own conflict, with nobody typing in it.
- `bmad-lanes next` gives the first thing to do in a project with four lanes, and says so when there is none.
- The count for OKR-1 is on #159.

## Boundaries

- Non-goal: a rule that makes the skills ask fewer questions (#159, item 4). BMAD 7.3's agent already makes small reversible choices herself. The new count says whether more is needed.
- Non-goal: merging, approving or arming auto-merge, by anyone but the owner.
- Non-goal: hosts other than GitHub, and measuring on Linux.
- Touch point: BMAD's developer agent, whom the rules instruct; owner: BMAD.

## References

- architecture — docs/adr/0013-a-landed-lane-looks-after-itself.md, section Decision
- issue — https://github.com/chhudson/bmad-lanes/issues/159

## Notes

- Decision: 2026-12-23, the owner accepted ADR 0013, with the lane's own fixes to its pull request and the review inside the build.
- Decision: 2026-12-23, build order. Story 1 comes first by the owner's choice and shares no code with story 2, so two lanes can start at once. Story 3 follows 2 because both change the developer agent's rules, and 1 because the agent hands out its command. Story 4 follows 1 and 3 because it uses the check for a finished lane and the list of pull requests.
- Decision: 2026-12-23, story 3 no longer needs a person. The wake was measured in a real lane before the story started (ADR 0013), so REQ-31 now asks for what is still open: that the command reaches origin and the host from there.
- Parked: REQ-71, OKR-1 — the count belongs to no story. It needs a release and a round of real lanes, and the owner runs both.
- Parked: caches left by lanes that are already gone. Story 1 removes a lane's cache with the lane; old ones can be deleted by hand from `~/.cache/bmad-lanes/lanes`.
- The release that carries this epic is a minor one: it adds two commands and a verb, and changes none.
