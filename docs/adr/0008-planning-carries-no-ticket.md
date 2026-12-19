# ADR 0008: a pull request that only plans carries no ticket

- Status: accepted (2026-12-19)
- Amends: ADR 0002, "The gate trusts only the base" (which ticket a branch with no claim carries)
- Evidence: two private projects on bmad-lanes, 2026-12-17 and 2026-12-19, so the facts this ADR
  rests on are repeated below

## Context

ADR 0002 has the gate find a branch's ticket from the claim that names the branch; failing that,
from the ticket whose status the branch changes since its fork point. It counted any change. Once
`protect` makes the gate a required check, that stops work on the plan itself:

- Reshaping an epic retires stories, which BMAD marks `dropped`. The gate failed such a branch on
  `claim-held`, `prerequisites-landed` and `status-built`. The way round it was to delete the
  entries from the plan, which loses the record that they were retired.
- An epic's retrospective accepted its stories, `built` to `done`. The gate failed `claim-held`,
  because each story's claim named the branch it had landed from. The stories were left at `built`.

Nobody can claim their way out of either: a retired story has no work to hold, and a landed one
cannot be claimed again. `UPGRADING.md` tells people to mark a story `blocked` when something outside
the plan holds it back, and that failed the same way.

The gate also stopped at the first ticket it found changed, so on a branch that retired one story and
built another, it judged the retired one.

## Decision

A branch that no claim names carries a ticket when it moves that ticket's status, since the fork
point, to `in-progress`, `in-review`, `built` or `done`. These changes carry none:

- to `draft`, `ready-for-dev`, `blocked` or `dropped`;
- between `built` and `done`, for a story that was already at one of them at the fork point.

The gate looks past them to the next ticket the branch changes. A status bmad-lanes does not know
counts as work, so a new one in BMAD fails the gate until somebody decides what it means.

A branch that a claim names is unchanged: it carries the claim's ticket whatever the status says, so
a lane whose build ended `blocked` still fails `status-built`.

This is safe for the order the gate protects. BMAD meets a prerequisite at `in-review`, `built` or
`done`, so none of the four planning statuses lets a dependent start, and a story marked `done` that
had not landed still needs its claim.

## Consequences

- Half-built code can reach main under a story marked `blocked` or `draft`, from a branch whose claim
  was released or that never had one. The gate already passed such code when the branch changed no
  status at all. The project's tests and the owner's review are the checks on it.
- Moving the last story of an epic from `built` to `done` can open an epic that waits for it. Anyone
  who can open a pull request can propose that, and the owner's merge decides it.
- A provider of the contract has to pass the new cases in `test/acceptance/gate.test.ts`.
  `CONTRACT_VERSION` stays 1: the output keeps its shape, and no branch that passed before fails now.
  Until this change, a branch no claim named failed on any change of status.

## Alternatives considered

| Alternative | Outcome |
|---|---|
| let only `dropped` and `built` to `done` through, the two cases seen | rejected: `blocked` and `draft` are the same act of planning, and the next project would hit them |
| tell planning from building by whether the branch changes files outside the plan folder | rejected: a planning branch may well touch docs, and the gate would start judging code |
| an exemption by branch name (`plan/…`) or label | rejected: a name says nothing about what the branch does, and any lane could take it |
| a claim for planning work | rejected: a claim is for one ticket, and a planning pull request changes many |
