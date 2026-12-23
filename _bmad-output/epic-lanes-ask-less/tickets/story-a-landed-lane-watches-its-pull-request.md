---
id: 3
type: story
title: "A landed lane watches its pull request"
parent: epic-lanes-ask-less
covers: ["REQ-31", "REQ-32", "REQ-33", "REQ-34", "REQ-35", "REQ-36", "REQ-37", "REQ-38", "REQ-39", "REQ-40", "REQ-41", "REQ-42", "REQ-43", "REQ-44", "REQ-45", "REQ-46", "REQ-47", "REQ-48", "REQ-49"]
okrs: ["OKR-1"]
invariants: ["INV-1", "INV-3", "INV-4", "INV-5"]
context: ["docs/adr/0013-a-landed-lane-looks-after-itself.md", "docs/adr/0010-status-says-when-a-landed-branch-conflicts.md", "docs/adr/0003-landing-claims-end-with-their-pull-request.md", "docs/adr/0007-lane-launcher-and-what-bounds-a-lane.md"]
after: [1, 2]
refined: true
hitl: false
risk: medium
---

# A landed lane watches its pull request

## Description

A lane that has landed looks after its own pull request, so the person no longer carries the news to it.

**Today.** A landed lane is idle. When its pull request merges, conflicts with main or fails a check, a person sees it on GitHub and types it into the lane. Nine of the 45 messages counted in #159 were such news.

**What changes.** A new verb, `lanes watch`, waits until there is news about the lane's pull request, then prints it and exits. The rules have the developer agent run it in the background after she lands. Claude does no work while it waits. When it exits, the session wakes: she clears a conflict or a failed check and lands again, or says that the lane is finished.

**What is known.** On 2026-12-23 a background command woke an idle session in a lane that `start` opened, in the second the command ended, with nobody typing (ADR 0013). It had waited 90 seconds. A wait of hours has not been tried, nor a background command that asks GitHub.

**Limits.** She stops after two failed-check fixes on one ticket, or when a conflict is beyond her. She reads no review comments: on a public repository anyone can write one.

## Requirements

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

## Invariants & Boundaries

- Binding invariants: `INV-1` (the owner merges), `INV-3` (the contract holds), `INV-4` (outside text is data), `INV-5` (not knowing is said)
- Must not change: a claim's state, lease or generation, and what `status`, `heartbeat` and `land` print.
- Must not use: `gh`, whose network calls fail in a lane's sandbox on macOS.
- Out: waking a lane because its branch fell behind main, reading review comments, and watching from the `--loop` session.

## Verification

| Case / ID | Input / Condition | Expected Observable Output | Check Method |
| --- | --- | --- | --- |
| REQ-31 | In the lane `start` opened for this ticket, once it has landed: `node src/cli.ts watch` as a background command, on the lane's own pull request | It waits with no outage while the checks run, and gives the news when there is some | By hand, after landing. The result file says that this check follows, and the closing message gives its result |
| REQ-32, REQ-33 | The fake GitHub: merged while it waits; merged before it starts; closed; merged between the two reads | `merged`, `merged`, `closed`, `merged`; exit 0 | Acceptance test |
| REQ-34 | The fake GitHub: one check failed and one passed; one cancelled; then a new commit whose checks run | `checks-failed` with the one name; it waits; it waits | Test |
| REQ-35 | Another merge changes the same line | `conflict` with the file | Acceptance test |
| REQ-36, REQ-37 | A short interval set by the test; origin and the host fail twice in between | One round of questions an interval; it goes on, then reports | Test |
| REQ-38 | No claim; a held claim | Exit 3, `no-claim`, for each | Negative test |
| REQ-39, INV-5 | `LANES_HOST=none`; git too old to test a conflict | `merged` is reported, with what could not be read | Acceptance test |
| REQ-40, INV-3 | `lanes capabilities` | `watch` is listed and the contract is 1; the suite's other tests pass unchanged | Acceptance test |
| REQ-41, REQ-42, REQ-43, REQ-44, REQ-45, REQ-46, REQ-47, REQ-48, REQ-49, INV-1 | BMAD's renderer on a project with the rules | The landing step says each of these, and never to merge | Rules test |
| REQ-43, REQ-44, REQ-47 | A scratch project with a bare remote, and an agent that landed | She clears a conflict, lands and watches again; after the merge she gives the `close` command | Field test, recorded in the result file |

Verify: in a lane with a landed ticket, run `lanes watch`, merge another branch that changes the same line, and see it exit with `conflict` and the file.

## References

- parent — _bmad-output/epic-lanes-ask-less/epic-lanes-ask-less.md, section Requirements
- architecture — docs/adr/0013-a-landed-lane-looks-after-itself.md, section Decision
- architecture — docs/adr/0010-status-says-when-a-landed-branch-conflicts.md, section Decision
- architecture — docs/adr/0003-landing-claims-end-with-their-pull-request.md, section Decision
- issue — https://github.com/chhudson/bmad-lanes/issues/159

## Notes

- Decision: 2026-12-23, the owner's yes to the first landing covers the lane's own fixes to that pull request.
- Decision: 2026-12-23, no person is needed: the wake was measured before the story started.
- If a background command turns out not to reach origin or the host from the sandbox, mark this ticket `blocked` with what it said. Story 4 then takes over the host operation and loses this one from its `after`, through a pull request that only plans.
- Not measured: a wait of an hour or more. The first pull requests after the release will show it.
- Known limits, for the README: the lane has to stay open; each time it wakes is a turn on the person's plan; Claude Code stops background commands when memory runs short and the session has been idle for 30 minutes; and it gives them 30 minutes, 2 hours at most, in an unattended session, which a lane opened with `--terminal bg` may be. Find that last one out.
- A cancelled check is not a failure to fix, and `lanes watch` waits on.
- The new host operation lists the open pull requests with their draft flag, newest commit and checks. Story 4 uses it too.
- The contract's comment, test/README.md and the Lanes section `install` writes into AGENTS.md describe the verb.
