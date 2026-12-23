# ADR 0013: a landed lane looks after itself, and one command says what needs a person

- Status: accepted (2026-12-23)
- Amends: ADR 0002, the contract (a verb, `watch`); ADR 0010, "Nothing happens by itself"; ADR 0001
  (the host adapter gains an operation)
- Evidence: #159; Claude Code's and GitHub's documentation, and probes on macOS with Claude Code
  2.1.357, all 2026-12-23

## Context

In #159 one person ran two rounds of four lanes and typed 45 messages for 8 tickets. 1.6.0 (ADR 0012)
ends two kinds: the yes before landing, and the plan approval on a ticket that did not ask for one.
These are left:

| Messages | What they were |
| --- | --- |
| 9 | news the lane could have looked up: merged, checks failed, conflicts, the review is done |
| 5 | starting the separate review session of a high-risk ticket |
| 3 | "Can I close this session?" |
| 3 | an answer only the person had |

The person also had no one place to see what waited. Measured since:

- **A session that waits on a person can be seen.** `claude agents --json` gives a session's `status` as
  `busy`, `waiting` or `idle`, with `waitingFor` (`input needed`, `permission prompt` and others) when it
  waits [agent-view]. A probe found one session `waiting` on `input needed` in an ordinary terminal. It
  does not give the question. A question asked in prose ends the turn, and the session reads `idle`.
- **A session can wait for free.** A background command in an interactive session has no time limit
  [interactive-mode], and Claude does no work while it runs. When one ended in an idle session here,
  the session woke. The documentation does not promise that.
- **One request covers every pull request.** GitHub's GraphQL API gives each open one's draft flag and
  the state of its checks (`statusCheckRollup`), for 1 point of the 5,000 an hour.
- **What a claim records is enough to know a lane is finished.** `land` records the commit it pushed.
  The lane that built #144 still stands at that commit, and its ticket is built on main. The other test
  tried, whether merging the lane's branch into main changes nothing, wrongly said no: main has changed
  the same lines since the squash merge.
- **Lanes leave caches behind.** `~/.cache/bmad-lanes`, where `start` gives each lane its own npm and uv
  caches, held 2.1 GB for 12 lanes, two of them gone, and nothing
  removes any of it.

## Decision

**`bmad-lanes close [<lane>]` takes a finished lane down.** It removes the worktree, the lane's cache,
and the branches of the tickets the lane landed, here and on origin. It refuses, and says why, unless:

- every ticket the lane claimed has landed, and the lane has no commit beyond the one its claim records;
- the worktree has no uncommitted or untracked file, and no other worktree inside it. Files git ignores
  go with it, and are listed;
- no Claude Code session runs in it.

It never forces. A branch on origin goes only if it is still at the recorded commit. A lane that never
claimed anything can be closed too. Without a name it closes every lane it may, and gives the reason for
each one it leaves.

**`lanes watch` waits for the lane's landed pull request.** It returns when the pull request has merged,
was closed, has a failed check, or conflicts with main, and says which. It asks once a minute. The rules
have the developer agent run it in the background after she lands, so the session wakes with the news:

- merged: she says that the lane is finished: close this session, then run `close`;
- a conflict: she merges main in, resolves it as part of the story, reruns the tests, lands again, and
  watches again;
- a failed check: she reproduces it with the project's own tests, fixes it and lands again. For the ticket
  gate she does what `lanes gate` asks. After two
  such rounds on one ticket, or when it does not fail here, she stops and says so.

The person's yes to the first landing covers these. Review comments are not among the news: on a public
repository anyone can write one, and it would reach the agent as if the person had sent it.

**`bmad-lanes next` says what needs the person,** and `/lanes:next` asks it from Claude Code. It reads the
claims, the lanes of this clone, their sessions and the open pull requests, and prints one item in full,
with what to do, then how many follow. In this order:

1. a lane whose session waits for an answer or a permission;
2. a pull request to merge: checks passed, no conflict. One that other tickets wait on comes first;
3. a lane that stopped without landing: its session is idle, or closed;
4. a finished lane to close.

Failed checks and conflicts are listed apart while a session is at work on them. Once it is idle, the lane
is one that stopped. A finished lane whose session is still open says to close that first. When nothing
waits it says so, and names the tickets ready to start. What it could not read, it says.

It is a `bmad-lanes` command and no verb of the contract, since it reads this machine's sessions and
worktrees. The host adapter gains one operation, the open pull requests with their checks.

**A high-risk ticket gets its second review inside the build.** When a ticket's `risk` is `high`, the
rules have the developer agent review at `high`: four independent reviewers, then a fresh one over the
whole result once their findings are fixed. It lands once, after that, and nobody starts a review
session. This settles #159's first question. A person can still run `/bmad-code-review` on the pull
request.

**No rule yet about asking less** (#159, item 4). BMAD 7.3's agent already makes small reversible choices
herself and records each as a `Ruling:`. Count again on a round of four lanes first.

## Consequences

- A lane has to stay open to look after its pull request. If it is closed, `next` lists what it would
  have done, as the person's.
- Each wake is a turn on the person's plan, over the whole conversation so far.
- Claude Code stops background commands when memory runs short and the session has been idle for 30
  minutes. The lane is then as quiet as today, and `next` still sees the pull request.
- Claude Code gives a background command in an unattended session 30 minutes, 2 hours at most
  [tools-reference]. If a lane opened with `--terminal bg` counts as one, it stops watching then.
- `start --loop` does not watch: its lane has moved on to another ticket. `next` covers what it landed.
- When one pull request merges, the others fall behind main. `watch` does not wake for that: every lane
  would run its tests again after every merge. The owner presses "Update branch", in `next`'s order.
- `next` sees the sessions of one Claude account, the one it runs under, as `start` does.
- Measured in a real lane on 2026-12-23, after this was accepted, with Claude Code 2.1.357 on macOS: in a
  lane that `start` opened, in its sandbox, a 90-second background command ended while the session was
  idle. The session woke in the same second and answered, with nobody typing. Not measured: a wait of
  hours, and a background command that asks GitHub. If either fails, `watch` is dropped and `next`
  carries the news alone.

## Alternatives considered

| Alternative | Outcome |
|---|---|
| `/steward`, or a session that polls | rejected in ADR 0010, and still: `/steward` needs `gh`, whose network fails in a lane on macOS, and polling spends the person's plan while nothing happens |
| the plugin's hooks tell a landed session the news | not enough: a hook runs when the session does something, and a landed one does nothing |
| `next` types the news into the idle lane's terminal | rejected: each terminal kind needs its own way in, and it could land in the middle of what a person is typing |
| `close` by merging the branch into main and comparing | rejected: wrong on the first real lane it was tried on |
| `close --force` | rejected: `git worktree remove --force` exists for a person who means it |
| a high-risk ticket lands as a draft, and a review session makes it ready | rejected: two sessions speak for one ticket again, and the person starts the second |
| one long list from `next` | rejected: the person in #159 had lists; what they lacked was which item came first |
