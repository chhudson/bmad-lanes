---
id: 2
type: story
title: "High-risk tickets are reviewed inside the build"
parent: epic-lanes-ask-less
covers: ["REQ-27", "REQ-28", "REQ-29", "REQ-30"]
okrs: ["OKR-1"]
invariants: ["INV-1", "INV-3"]
context: ["docs/adr/0013-a-landed-lane-looks-after-itself.md", "docs/adr/0012-lanes-build-with-bmads-developer-agent.md"]
after: []
refined: true
hitl: false
risk: low
---

# High-risk tickets are reviewed inside the build

## Description

A high-risk ticket is reviewed by fresh reviewers before it lands, and the person starts no second session for it.

**Today.** A person who wants a second look at a high-risk ticket opens another session and runs a code review there. Two sessions then speak for one ticket. Five of the 45 messages counted in #159 started such a review.

**What changes.** BMAD marks every ticket's `risk` as `low`, `medium` or `high`. Its developer agent can review at level `high`: four independent reviewers, then a fresh one over the whole result. The rules bmad-lanes installs tell her to use that level when the ticket's `risk` is `high`. It lands once, after that.

**What stays.** Other tickets keep the project's own review level. A person can name a level in the request, and can still run a code review on the pull request.

## Requirements

- **REQ-27 — Review at high:** WHEN the developer agent builds a ticket whose `risk` is `high`, she shall review it at level `high`.
- **REQ-28 — Person's level wins:** WHERE the person's request names a review level, the developer agent shall use that level.
- **REQ-29 — Other tickets:** WHEN the developer agent builds a ticket whose `risk` is not `high`, she shall review it at the level the project sets.
- **REQ-30 — Review not finished:** IF the review of a ticket whose `risk` is `high` cannot be completed, THEN the developer agent shall not land that ticket.

## Invariants & Boundaries

- Binding invariants: `INV-1` (the owner merges), `INV-3` (the contract holds)
- Must not change: the `review` setting in a project's own `_bmad/custom/` files, and the rules for `bmad-build` and `bmad-build-auto`.
- Out: landing as a draft.

## Verification

| Case / ID | Input / Condition | Expected Observable Output | Check Method |
| --- | --- | --- | --- |
| REQ-27, REQ-28, REQ-29 | BMAD's renderer on a project with the rules, with a person and in autonomous mode | The instruction is there in both, before the list of actions, with the exception for a level the person named and for other risks | Rules test |
| REQ-30 | The rendered landing step | It says that a ticket whose required review is not complete is not landed | Rules test |
| INV-3 | BMAD's own check of the rules on every skill | No errors and no warnings | Rules test, as today |
| REQ-27, REQ-29 | Two small tickets in a scratch project, one `high` and one `low`, each given to a fresh agent | The first result file says `review: "high"`, the second the project's level | Field test, recorded in the result file |

Verify: install the rules in a scratch BMAD 7.3 project, give a fresh agent a ticket with `risk: high`, and read `review:` in its result file.

## References

- parent — _bmad-output/epic-lanes-ask-less/epic-lanes-ask-less.md, section Requirements
- architecture — docs/adr/0013-a-landed-lane-looks-after-itself.md, section Decision
- architecture — docs/adr/0012-lanes-build-with-bmads-developer-agent.md, section Decision
- issue — https://github.com/chhudson/bmad-lanes/issues/159

## Notes

- Decision: 2026-12-23, the owner accepts a review by fresh reviewers inside the builder's session in place of a separate session.
- The Lanes section `install` writes into AGENTS.md says it in one sentence.
