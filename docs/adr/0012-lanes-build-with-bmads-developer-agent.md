# ADR 0012: lanes build with BMAD's developer agent

- Status: proposed (2026-12-23)
- Amends: ADR 0007 ("`bmad-lanes start`" and "`--loop`": what each opens), ADR 0002 (builds now read
  `plan_checkpoint`)
- Evidence: #160, BMAD 7.3.0's source at tag `v7.3.0`, and #159's count of one person's messages

## Context

BMAD 7.3.0 (2026-12-23) deprecates `bmad-build` and `bmad-build-auto`. Both still run when called by
name. BMAD plans to turn them into shims that forward to the developer agent, `bmad-agent-dev`
(Amelia), and later to remove them. She now builds, debugs, reviews and commits herself, with a person
in the chat or in autonomous mode (`auto`).

bmad-lanes 1.5.2 depends on the old skills in two places. `start` opens them, and the rules that claim,
renew and land a ticket are written for them. Measured on 2026-12-23 against 7.3.0:

- The suite passes but for the two tests of the rules. The keys that pointed the dev agent's
  unattended loop at `lanes ready` are gone, and BMAD skips an unknown key with a warning. The loop
  went with them, so `start --loop` asks for an action that does not exist.
- Rendered with 1.5.2's rules, the agent is told that lanes exist and that agents never merge. She is
  told nothing about claiming, renewing or landing.
- With a person in the chat, `plan_checkpoint` appears in none of the files her build reads. Only
  autonomous mode reads it, and there it stops only on a ticket nobody has refined.
- She can run a whole epic (`ORCHESTRATE`), giving each ticket to a worker in a worktree she makes. No
  worker of hers claims a ticket for its lane.
- When a build ends `blocked`, she leaves its edits uncommitted.

## Decision

**bmad-lanes 1.6.0 needs BMAD 7.3.0 or later.** `install` and `update` read the version BMAD records
in `bmod-method/bmod.toml`, in each skills folder the project keeps. They refuse when the oldest one
found is before 7.3.0, and write nothing. A project that keeps no skills folder gets a note, since its
BMAD version cannot be read. `start` needs 1.6.0 pinned on origin/main, whose rules know the agent.

**`start` opens the developer agent:** `/bmad-agent-dev auto ticket <ticket>`, or
`/bmad-agent-dev ticket <ticket>` with `--human`. Its options and output stay as they are.

**The rules move to her.** Before a build she checks that this lane holds the ticket and claims it if
not, as a person's claim when a person is in the chat. If lanes refuses, she builds nothing and leaves
the ticket's status alone, because marking it `blocked` would write to a ticket another lane may hold.

**Landing asks nothing** (#159, item 1). At `built` and committed she runs `.lanes/lanes land`, with or
without a person. Building in a lane is the person's yes to that push, which opens a pull request and
merges nothing. The rule for `bmad-build` changes the same way. In #159's count none of the 45 messages
was a no.

**A person approves a plan only where the plan says so.** With a person in the chat, a ticket with
`plan_checkpoint` stops once, before any edit, for them to approve what she will change. A ready ticket
without the flag is built without that stop. `bmad-build` stopped on every ticket. Eight of the 45
messages were those approvals. In autonomous mode BMAD's own checkpoint applies.

**`--loop` becomes an action of ours.** The rules add `LANES` to the agent's menu, and `start --loop`
opens `/bmad-agent-dev auto LANES`. It takes tickets from `.lanes/lanes ready`, claims each, and gives
it to one worker, a subagent (ADR 0007 has why it is never a new `claude` process). It differs from
BMAD's old loop in two ways. It passes over a ticket with `plan_checkpoint`, as with `hitl`, and names
it in its report. And it stops at the first ticket that does not land, because that ticket's edits are
uncommitted in the worktree and the next claim would carry them onto another ticket's branch.

**One ticket per lane stays the rule.** In a lane `ORCHESTRATE` may split the one ticket the lane holds
among workers, who run no `lanes` command. Several tickets take several lanes, or the loop.

**Code review commits what it fixed.** BMAD 7.3's review leaves its fixes uncommitted unless
`on_complete` says otherwise, so ours says to commit them and, on a `landing` claim, to land again. BMAD
now offers to post an approval; the rule says that agents never do.

**The old build skills keep their rules** for as long as BMAD ships them as skills of their own.

It is a minor release. No command, option, output or exit code changes. A project on an older BMAD
keeps working on 1.5.2, since `update` refuses there and changes nothing.

## Field test

On 2026-12-23, in a scratch project with six small tickets and a local bare remote, fresh Claude
subagents (Sonnet) were each given only the message `start` types and the lane's folder. Checked
afterwards in git:

- `ticket 1.2`, with a person: claimed with `--human`, and stopped for the plan with no file touched, as
  the ticket has `plan_checkpoint`. Once approved, she wrote the test first, recorded its red run,
  committed, and landed without asking. The gate passed the branch.
- `auto LANES`, first round: 1.1 and 1.3, each built by its own subagent, reviewed by a subagent of that
  one, and landed. Once merged, lanes read all three as landed from their `*-result.md`.
- `auto LANES`, second round: 1.4 has `plan_checkpoint` and was passed over. 1.5's criteria contradict
  each other: it ended `blocked`, and the loop stopped. 1.6, ready and free, was not claimed.

It found one trap in BMAD 7.3.0. The agent's template asks for the ticket's "exact id" in the result
file. One wrote the ref, `1.1`, where `tickets.py mark` had written `1`. `tickets.py` then no longer
takes the file for the ticket's, so a finished ticket reads as not built. The rules now say to keep
that line.

Not measured: a lane that `start` opened, in its sandbox and terminal, building with this agent; a
landing on GitHub by her; `ORCHESTRATE` in a lane; and the code review rule. The sandbox engine alone
was given the file operations `tickets.py` now uses (#160), and allowed them.

## Consequences

- A project updates BMAD first and bmad-lanes second, in one pull request. UPGRADING.md has the steps.
- A lane that is building when that pull request merges keeps the old skills until it merges main in.
  BMAD 7.3 still reads the `*-plan.md` that lane wrote. New builds write `*-result.md`.
- An unmarked ticket is built before a person has seen how. The pull request shows it. A ticket whose
  plan needs a person first gets `plan_checkpoint` when it is planned.
- A pull request can open before a separate review of a high-risk ticket. The owner still decides when
  to merge. Whether such a ticket should land as a draft stays open in #159.
- A version that BMAD records differently in a later release reads as unknown, which gives the note.

## Alternatives considered

| Alternative | Outcome |
|---|---|
| keep opening the deprecated skills | rejected: it works today, and stops when BMAD makes them shims, on BMAD's schedule |
| support BMAD 7.2 and 7.3 in one release | rejected: `start` would open one of two agents, and each rule would warn on one of the two versions |
| 2.0.0 | not needed: nothing that works today stops working, since an older BMAD keeps 1.5.2 |
| drop `--loop`, as BMAD did | rejected: a breaking change, and the agent's menu takes an action of ours |
| `ORCHESTRATE` as the loop | rejected: it gathers several tickets on one integration branch, and a lane's branch and pull request carry one |
| loop on past a blocked ticket | rejected: its uncommitted files would follow the lane to the next ticket's branch |
| stop for a plan on every ticket, as `bmad-build` did | rejected by the owner, 2026-12-23: a project marks the tickets that need it |
