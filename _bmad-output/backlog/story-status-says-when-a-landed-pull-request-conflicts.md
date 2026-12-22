---
id: 1
type: story
title: "Status says when a landed pull request conflicts"
context: ["docs/adr/0010-status-says-when-a-landed-branch-conflicts.md"]
after: []
refined: true
hitl: false
risk: medium
---

# Status says when a landed pull request conflicts

## Description

A person who runs `lanes status` sees which landed pull requests conflict with main, and in which files. A session that returns to such a lane is told, with the steps to clear it.

## Requirements

- **REQ-01 — Conflict:** WHEN a `landing` claim's branch on origin conflicts with main, `lanes status` shall list the conflicting files in that claim's `conflicts`.
- **REQ-02 — Clean branch:** WHEN a `landing` claim's branch merges into main without `.gitattributes`, `lanes status` shall report an empty `conflicts` list.
- **REQ-03 — Union file:** WHEN only the `merge=union` attribute would merge a file, `lanes status` shall list that file in `conflicts`.
- **REQ-04 — Branch gone:** IF a `landing` claim's branch is missing from origin, THEN `lanes status` shall report that claim's `conflicts` as null.
- **REQ-05 — Git too old:** IF the installed git is older than 2.41, THEN `lanes status` shall report `conflicts` as null.
- **REQ-06 — Fetch fails:** IF fetching one claim's branch fails, THEN `lanes status` shall report that claim's `conflicts` as null.
- **REQ-07 — Status still answers:** IF any claim's `conflicts` is null, THEN `lanes status` shall exit 0 with every claim listed.
- **REQ-08 — Other states:** WHILE a claim reads `held`, `expired` or `landed`, `lanes status` shall omit `conflicts` from it.
- **REQ-09 — Heartbeat:** WHEN `lanes heartbeat` reports a `landing` claim, it shall give `conflicts` by the same test as `lanes status`.
- **REQ-10 — Heartbeat still answers:** IF the test cannot run, THEN `lanes heartbeat` shall exit 0 with `conflicts` null.
- **REQ-11 — Heartbeat while building:** WHILE the lane's claim is `held`, `lanes heartbeat` shall omit `conflicts`.
- **REQ-12 — Cleared:** WHEN the lane merges main in, resolves the conflict and lands again, `lanes status` shall report an empty `conflicts` list.
- **REQ-13 — Session told:** WHEN a session starts in a lane whose landed branch conflicts, the session-start message shall state the number of conflicting files.
- **REQ-14 — Session steps:** WHEN that message reports a conflict, it shall say to merge origin/main, resolve, rerun the tests and run `.lanes/lanes land`.
- **REQ-15 — No names:** The session-start message shall contain no file name taken from the branch.
- **REQ-16 — Nothing to say:** IF `conflicts` is absent, null or empty, THEN the session-start message shall read as it does in 1.4.0.
- **REQ-17 — Conflicts first:** WHEN `/lanes:status` reports claims, it shall list the conflicting ones first.
- **REQ-18 — Could not tell:** WHEN a claim's `conflicts` is null, `/lanes:status` shall say that lanes could not tell.
- **REQ-19 — Documented:** The README, the contract and the Lanes section `bmad-lanes install` writes shall say what a list, an empty list and null mean.
- **REQ-20 — Git version:** The README shall name git 2.41 as the version this check needs.

## Invariants & Boundaries

- Must not change: a claim's state, lease or generation; the claims that `ready`, `claim` and `land` print; the ticket gate; `CONTRACT_VERSION`, which stays 1.
- Must not change: exit 4 when origin cannot be reached for main and the claims.
- Must not touch: the lane's checkout or its index.
- Out: waking a session, sending a notice, and naming `/steward` (ADR 0010). A pull request that is behind main but merges cleanly is not reported.

## Verification

| Case / ID | Input / Condition | Expected Observable Output | Check Method |
| --- | --- | --- | --- |
| REQ-01 | Two lanes land changes to one line; the first merges | The second claim has `conflicts: ["app/cart.ts"]` | Acceptance test |
| REQ-02 | A landed branch behind main that merges | `conflicts: []` | Acceptance test |
| REQ-03 | `.gitattributes` on main has `deferred-work.md merge=union`; both sides append to that file | `deferred-work.md` is in `conflicts` | Acceptance test |
| REQ-04, REQ-07 | The landed branch is deleted from origin, beside a second claim | `conflicts: null`, exit 0, both claims listed | Acceptance test |
| REQ-05, REQ-06, REQ-07, REQ-10 | A stub git that says it is 2.40, and one that fails on the branch's fetch | `conflicts: null` and exit 0, from both verbs | Negative test |
| REQ-08 | A held claim, a lapsed one, a landed one, and one whose pull request was closed | No `conflicts` key on any | Acceptance test; the closed one with the fake GitHub |
| REQ-09, REQ-11, REQ-12 | The lane of REQ-01: while building, landed in conflict, and landed again | `heartbeat` has no `conflicts`, then the file, then an empty list | Acceptance test |
| REQ-13, REQ-14, REQ-15 | The plugin's hook in the lane of REQ-01 | The count and the four steps, and no `app/cart.ts` | Plugin test |
| REQ-16 | `heartbeat` replies with `conflicts` absent, null and empty | The 1.4.0 message, word for word, each time | Plugin test |
| REQ-17, REQ-18, REQ-19, REQ-20 | The skill and the documents | The skill puts conflicting claims first and says when lanes could not tell; each document explains the three values | Reading, and the plugin's own validation |

Verify: land two tickets that change the same line, merge the first, and run `lanes status`: it names the file on the second. Merge main into that lane, resolve, land again, and the list is empty.

## References

- source — https://github.com/chhudson/bmad-lanes/issues/114
- architecture — docs/adr/0010-status-says-when-a-landed-branch-conflicts.md, section Decision
- contract — docs/adr/0002-lanes-contract-and-claim-lifecycle.md, section Decision
- how a landing claim ends — docs/adr/0003-landing-claims-end-with-their-pull-request.md, section Decision

## Notes

- Decision (2026-12-22): one standalone story and not an epic. `status`, `heartbeat` and the session message are one capability, and a person verifies them together.
- Decision (2026-12-22): risk is medium. `heartbeat` runs in every working lane, so a mistake there reaches lanes that have no conflict.
- Decision (2026-12-22): when lanes cannot tell, `/lanes:status` says so and the session-start message stays quiet, so that an old git does not repeat it at every session start (REQ-16, REQ-18).
- Decision (2026-12-22): a failed fetch of one claim's branch gives null for that claim, and only a failed fetch of main and the claims exits 4 (REQ-06). ADR 0010 names two causes of null; this is a third.
- Open question: does this repository's test suite run inside the sandbox that `bmad-lanes start` puts around a lane? This is the first ticket built in one. Record in the plan what was blocked, and report it. Skip or weaken no test to get past it.
