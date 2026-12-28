# bmad-lanes

bmad-lanes runs several coding agents, and the people working beside them, on one
[BMAD Method 7](https://github.com/bmad-code-org/BMAD-METHOD) plan at the same time. Each works in a
lane: a git worktree of your clone that builds one ticket at a time. bmad-lanes decides which lane
may build which ticket, holds a ticket back until the work it depends on has merged, and sends each
lane's work to `main` through a pull request that you review and merge. It is made for 2 to 4 lanes
on one repository.

It ships as the npm package [`bmad-lanes`](https://www.npmjs.com/package/bmad-lanes) and a Claude
Code plugin, `lanes`. Version 1.0.0 came out on 2026-12-15, and the
[releases](https://github.com/chhudson/bmad-lanes/releases) say what changed in each version since.
The design is [ADR 0001](docs/adr/0001-bmad-lanes-v1-architecture.md), and what is left to do is in
the [issues](https://github.com/chhudson/bmad-lanes/issues).

Looking for the BMAD 6 and beads template? It is v0.x, on the
[`v0` branch](https://github.com/chhudson/bmad-lanes/tree/v0), and its releases are unchanged.
[UPGRADING.md](UPGRADING.md) takes a v0.5 project to v1.

- [How it works](#how-it-works)
- [What it looks like](#what-it-looks-like)
- [What you need](#what-you-need)
- [Setting up a project](#setting-up-a-project)
- [The Claude Code plugin](#the-claude-code-plugin)
- [Starting a lane](#starting-a-lane)
- [After a lane lands](#after-a-lane-lands)
- [When several lanes run](#when-several-lanes-run)
- [Closing a lane](#closing-a-lane)
- [Several accounts](#several-accounts)
- [Holding a ticket back](#holding-a-ticket-back)
- [How your project releases](#how-your-project-releases)
- [Releasing several tickets at once](#releasing-several-tickets-at-once)
- [Commands](#commands)
- [Limits and trust](#limits-and-trust)
- [Documentation](#documentation)
- [Working on bmad-lanes](#working-on-bmad-lanes)

## How it works

BMAD 7 keeps the plan in your repository as a tree of tickets (initiatives, epics and stories), and
each story records its status and the tickets it comes after. A ticket goes through a lane in five
steps. `lanes` in them is `.lanes/lanes`, the command `install` writes into your project.

1. `lanes ready` lists the tickets a lane may start. It runs BMAD's own `tickets.py next` on a
   freshly fetched `origin/main` and leaves out the tickets other lanes hold, so a ticket becomes
   ready only once every ticket it comes after has merged. Read in a lane's own worktree, BMAD would
   count a prerequisite as met as soon as it was built there, before anyone had reviewed it.
2. `lanes claim 1.2` claims ticket 1.2 and switches the lane to the ticket's branch, such as
   `epic-pricing/2-pricing-rules`. A claim is a ref, `refs/claims/<initiative>/<ticket>`, pushed to
   your shared remote with `git push --force-with-lease`, so when several lanes ask for one ticket at
   once the remote accepts exactly one of them. On github.com, 70 races among four lanes started
   within 5 ms of each other each had exactly one winner
   ([ADR 0001](docs/adr/0001-bmad-lanes-v1-architecture.md)).
3. The lane builds the ticket with BMAD's developer agent, `bmad-agent-dev`, on her own or with a
   person, and `lanes heartbeat` renews the claim while she works. An agent's claim lapses 30 minutes after
   its last renewal, a person's after 8 hours. The next lane to claim a lapsed ticket takes it over,
   so an agent that crashed holds nothing up and nobody has to clear its claim by hand.
4. Once the story is built, `lanes land` pushes the branch and opens its pull request, or marks a
   draft one ready for review. While that pull request is open, the claim does not lapse. `lanes watch`
   then waits until it merges, is closed, fails a check or conflicts with `main`, and says which. The
   agent in the lane clears a conflict or a failed check and lands again
   ([below](#after-a-lane-lands)).
5. The ticket gate, a CI check that bmad-lanes installs, fails the pull request while a
   prerequisite has not merged, the story is not built, the lane no longer holds the claim, or the
   branch is behind `main`. Your project's own tests run beside it. You review and merge: the rule
   bmad-lanes writes into `AGENTS.md` is that agents open pull requests and never approve or merge
   them.

You seldom type these yourself. `install` adds rules to BMAD's `_bmad/custom/rules.toml` so that
BMAD's developer agent claims, renews, lands and watches on her own, and `npx bmad-lanes start` claims a ticket
and opens Claude Code in its lane. Every `lanes` call prints one JSON object and exits with a fixed
code, so an agent or a script can act on what it says.

## What it looks like

Two lanes, `alpha` and `beta`, in the sample plan the test suite builds, where story 1.2 comes after
1.1. `lanes` prints each object on one line; the first one is formatted here.

```console
alpha$ .lanes/lanes claim 1.1
{
  "ok": true,
  "verb": "claim",
  "claim": {
    "initiative": "initiative-shop",
    "ticket": "1.1",
    "lane": "you@laptop/alpha",
    "state": "held",
    "generation": 1,
    "expires": "2026-12-21T03:06:03.829Z",
    "branch": "epic-pricing/1-pricing-contract",
    "human": false
  },
  "lane": { "id": "you@laptop/alpha", "port": 30019 },
  "takeover": null
}
```

A lane's id is `<user>@<host>/<worktree name>`, and its port, here 30019, is derived from the id. In
the other lane, 1.1 is taken and 1.2 is still waiting on it, so both claims are refused with exit
code 3 (`holder` trimmed):

```console
beta$ .lanes/lanes claim 1.1
{"ok":false,"verb":"claim","reason":"held","message":"initiative-shop 1.1 is held by you@laptop/alpha","holder":{…}}
beta$ .lanes/lanes claim 1.2
{"ok":false,"verb":"claim","reason":"not-ready","message":"BMAD does not list 1.2 as ready to start on origin/main: its prerequisites have not landed"}
```

## What you need

- git, Node 22.18 or later, and [uv](https://docs.astral.sh/uv/), which runs BMAD's `tickets.py`.
  Telling whether a landed pull request conflicts with `main` takes git 2.41 or later. With an older
  git the rest of lanes works, and `lanes status` says that it could not tell.
- A BMAD project, version 7.3.0 or later, that is installed (`npx bmad-method install`) and set up (say
  "bmad setup" in your coding agent), with `main` on the shared remote already. On an older BMAD 7,
  update it first: [UPGRADING.md](UPGRADING.md) has the steps.
- GitHub. Claims, readiness, status and events use plain git and work against any single shared
  remote, but opening pull requests and protecting `main` are built for GitHub only
  (`LANES_HOST=none` turns those calls off). Making the gate a required check takes a public
  repository, or a private one on GitHub Pro, Team or Enterprise Cloud.
- Claude Code, for `npx bmad-lanes start` and the `lanes` plugin. Another coding agent can work a
  lane by running `.lanes/lanes` itself, as the Lanes section that `install` adds to `AGENTS.md`
  tells it to.

`start` runs on macOS and Linux, and on Windows inside WSL2.

## Setting up a project

Push `main` to the shared remote first, then, in the project's main checkout:

```bash
git switch -c chore/bmad-lanes
npx bmad-lanes install --dry-run   # lists every file it would write, and writes nothing
npx bmad-lanes install
```

1. On a branch, run `npx bmad-lanes install`, commit what it lists, and land it through a pull
   request. The pre-push guard it puts in the clone refuses pushes to `main`, so push `main` before
   installing, not after.
2. Have CI run the project's tests. The gate checks the ticket, not the code, and bmad-lanes
   writes no test workflow: the command, runtime and services are the project's to choose, and
   `install` warns while no workflow but the gate runs on pull requests. Add one that runs the tests
   on `pull_request`, which is what `protect` can require before a merge, and on `push` to main,
   which catches anything that reaches main another way. Hold it to the bar this repository's own
   CI meets:
   - triggers `pull_request` and `push` only, never `pull_request_target`;
   - `permissions: { contents: read }`;
   - actions pinned to a commit SHA, with the version in a comment;
   - no `${{ }}` inside `run:`;
   - `persist-credentials: false` on the checkout;
   - a job name that stays put, since it is the check's name.

   It can be a ticket in the plan: a lane builds it test-first, and you review it like any other
   work.
3. Once the gate's workflow is on `main`, `npx bmad-lanes@<version> protect --require-check <check>`
   makes the gate and your tests' check required; `install`'s last note gives the command with the
   version filled in, and `protect` warns when it would require the gate alone. GitHub allows that
   on a public repository, or on a private one with GitHub Pro, Team or Enterprise Cloud. A private
   repository on GitHub Free cannot be protected: the gate still reports on every pull request, but
   a failing gate does not block a merge. A rerun keeps every check main already requires and adds
   the ones you name; to drop one, remove it from the ruleset `bmad-lanes: main` in GitHub's
   settings.
4. `npx bmad-lanes lane <name>` makes a lane, a worktree in `.lanes/worktrees/<name>`, and
   `start` (below) makes one and starts it on a ticket. The Lanes section that `install` adds to
   `AGENTS.md` says how a lane claims, builds and lands a ticket.
5. A new release reaches a project only through `npx bmad-lanes@<version> update`, run on a branch
   and landed like the install: `.lanes/lanes`, the gate's workflow and the plugin's hooks all run
   the version the project pins.

`<version>` in these commands is the bmad-lanes version the project pins, which `install` prints
and `.lanes/installed.json` records.
[SECURITY.md](SECURITY.md#what-bmad-lanes-writes-and-runs-in-a-project) lists every file `install`
writes and what each one runs.

## The Claude Code plugin

The plugin, `lanes`, adds `/lanes:` skills and keeps a lane's claim renewed while Claude works:
`/plugin marketplace add chhudson/bmad-lanes`, then `/plugin install lanes@bmad-lanes` at user
scope (from a shell: `claude plugin install lanes@bmad-lanes --scope user`). A lane is its own
checkout, so a project-scope install, which lives in the main checkout's `.claude/settings.json`,
reaches a lane only once that file is committed and on the lane's branch. The plugin's hooks do
nothing outside a bmad-lanes project, and a lane without the plugin still works and is still
guarded; the plugin saves steps.

| Skill | What it does |
|---|---|
| `/lanes:setup` | runs `install`, or `update`, after showing you its dry run |
| `/lanes:start` | starts a lane in a new terminal (below) |
| `/lanes:new-lane` | makes a lane's worktree |
| `/lanes:next` | says what needs you first, what to do about it, and how many more wait ([below](#when-several-lanes-run)) |
| `/lanes:ready` | lists the tickets ready to start, and which lanes hold the rest |
| `/lanes:status` | shows every claim, starting with the landed pull requests that conflict with `main`: which lane holds which ticket, and what waits to land |
| `/lanes:claim` | claims a ticket for this lane |
| `/lanes:land` | pushes the lane's branch and puts its pull request up for review |
| `/lanes:release` | gives up this lane's claim, so another lane can take the ticket |
| `/lanes:accounts` | sets up several Claude and GitHub accounts side by side (below) |

`/lanes:setup`, `/lanes:start` and `/lanes:release` run only when you type them. At session start
the plugin tells Claude which ticket the lane holds, and how to clear the conflict when the lane's
landed pull request has one with `main`. While Claude works it renews the claim in the background, at
most once every 10 minutes. The skills pre-approve no command, so your permission settings decide what
Claude may run. [plugin/README.md](plugin/README.md) has the rest.

## Starting a lane

`npx bmad-lanes@<version> start <lane> <ticket>`, run in the main checkout, starts a lane in one
step; `/lanes:start` does the same from Claude Code, and runs only when you type it. It reads the
bmad-lanes version origin/main pins, prints the Claude and GitHub accounts the lane will run as,
makes the lane's worktree if it is missing, claims the ticket in your shell, and opens Claude Code
in the lane on `/bmad-agent-dev auto ticket <ticket>`. A refused claim stops it there, with nothing
opened. `--human` claims as a person and leaves out `auto`, so the agent works with you in the chat;
`start <lane> --loop` has her build the ready tickets one after another, claiming each as she reaches
it; `--dry-run` prints what it would do. A ticket outside BMAD's active initiative, such as a
standalone story in its `backlog/`, needs `--initiative <folder>`: `start alpha 1 --initiative backlog`.

To reopen a lane whose terminal you closed, run the same command again: it opens a new session on the
claim the lane still holds. From 1.5.2, `start` opens nothing in a lane that has a Claude Code session
running, busy or idle, since two in one worktree overwrite each other's work. Go back to that
session, or close it first.

What the agent asks you, and what she does not:

- She lands a finished ticket without asking. Landing pushes the branch and opens its pull request;
  the merge is yours. Your yes to that also covers her own fixes to that pull request.
- With `--human`, she stops for you to approve her plan only on a ticket with `plan_checkpoint` in the
  plan. Any other ready ticket she builds straight away. Ask Sofia, BMAD's product owner, to set the flag
  on a ticket whose plan you want to see first.
- With `--loop`, she passes over tickets with `hitl` or `plan_checkpoint`, which need a person, and
  names them at the end. She stops at the first ticket that does not land, because its unfinished work
  is still in the worktree, and at a ticket with `done_checkpoint` once it has landed.

```bash
npx bmad-lanes@<version> start alpha 1.1 --terminal tmux --dry-run
```

`--terminal`, else the environment variable `LANES_TERMINAL`, says where the session opens:

| Value | Where the session opens |
|---|---|
| `herdr` | a Herdr tab, in the space you ran `start` in or another you pick |
| `tmux` | a window in the current tmux session, or in a detached session `lanes` |
| `iterm` | an iTerm2 tab |
| `terminal` | a Terminal window |
| `bg` | `claude --bg`, which `claude attach` opens |
| `none` | nowhere: `start` prints the command for you to run. This is the default, and when nothing chose it, `start` also says how to have it open the session |

From 1.4.0, a lane in Herdr opens in the space whose terminal ran `start`, whichever space the
window shows by then. When this machine has several, `start` lists them before it claims: press
Enter for that one, or type another's number. `--space <name>` chooses without asking. Where nobody
can answer, as when Claude Code runs `start`, it asks nothing and prints the space and the others.

The first time `iterm` or `terminal` runs, macOS asks whether the app your shell runs in, such as
Herdr Core, may control iTerm or Terminal, and `start` waits for your answer. While that app's
switch for it is off in System Settings › Privacy & Security › Automation, `start` stops at once and
says so.

From 1.4.0, `--model <name>`, else `LANES_MODEL`, picks the model the session opens on, by the
names `claude --model` takes, such as `opus`. With neither, Claude Code picks as it does in any
session.

The session gets the lane's port in `LANES_PORT` and runs under the lane policy, Claude Code's
sandbox with the settings [SECURITY.md](SECURITY.md#what-bounds-a-lane) lists. There a command that
needs a host other than GitHub, npm or PyPI fails: add the host to `sandbox.network.allowedDomains`
in your own Claude user settings, since a project's `.claude/settings.json` cannot widen the policy.

A lane has one port. A tool that also opens a second, fixed port still clashes when two lanes run it
at once, so move that port or turn it off in a lane. The Cloudflare Vite plugin is one: it opens a
debugging inspector on port 9229 by default, under `vite preview` as well as `vite dev`, and
end-to-end tests in two lanes at once failed on it with `EADDRINUSE 127.0.0.1:9229`. Its
`inspectorPort` option moves the inspector or disables it.

`start` needs the project on bmad-lanes 1.6.0 or later, which needs BMAD 7.3.0 or later. Each lane
draws on your Claude plan's usage, and lanes on one account share its usage windows.

## After a lane lands

Leave the session of a landed lane open. BMAD's developer agent has started `lanes watch` in the
background, which asks your remote and GitHub about the pull request once a minute. Claude does no work
meanwhile. When there is news, the command ends, and Claude Code wakes the session:

| News | What the agent does |
|---|---|
| `merged` | says that the lane is finished, with the `close` command to run |
| `conflict` | merges `main` in, resolves the conflict, reruns the tests, lands again and watches again |
| `checks-failed` | reproduces the failure in the lane, fixes it, lands again and watches again. For the ticket gate she does what `lanes gate` asks |
| `closed` | tells you, and changes nothing |

She stops, and says why, when a check fails after two such fixes on one ticket, when a failure does not
appear in the lane, when the check deploys, publishes or needs a secret, or when a conflict is beyond her.
She reads no review comments, since on a public repository anyone can write one: bring those to her
yourself. A branch that is only behind `main` does not wake her either. "Update branch" on the pull request
settles that.

What this does not cover:

- Each wake is a turn on your Claude plan, over the whole conversation so far.
- A closed session watches nothing, and `start` opens no new one on a ticket that has landed. The `--loop`
  session does not watch what it landed. [`next`](#when-several-lanes-run) shows you what they miss.
- Claude Code stops background commands when the machine runs short of memory and the session has been
  idle for 30 minutes.
- A lane opened with `--terminal bg` can stop watching sooner. Claude Code may stop an idle background
  session an hour after you last had it open, unless you pin it (`Ctrl+T` in `claude agents`). It also gives
  background commands in unattended sessions 30 minutes, or 2 hours at most, and its documentation does
  not say whether a `--bg` session counts as one. After such a limit the agent starts `watch` anew; in a
  session that was stopped, nothing does.
- A fine-grained personal access token cannot read check runs, which is what GitHub Actions reports. With
  one, the agent does not hear that they failed, and `watch` names `checks` in `unread`.

## When several lanes run

`npx bmad-lanes@<version> next`, run in the main checkout, says what needs you first, what to do about it,
and how many more wait. `/lanes:next` does the same from Claude Code. It changes nothing.

```console
$ npx bmad-lanes@<version> next
First, a session that waits for you:
  ticket  2.1 of initiative-shop
  lane    beta, in /you/shop/.lanes/worktrees/beta
  why     its session waits for you: input needed
  do      go back to its session "beta · ticket 2.1" (process 4242, waiting, since 2026-12-22 05:18 UTC) and answer it
1 more: 1 pull request to merge (--json gives each in full)
```

It goes through these in order:

| Comes | What waits | What it says to do |
|---|---|---|
| first | a lane whose session asks you something | go to that session. Claude Code says what kind of thing it waits for, and never the question |
| second | a pull request without a conflict and without a check that failed or still runs, from any lane of the project | merge it, after "Update branch" when `main` has moved on. It says when a check was cancelled and has to run again first, and when none ran. The one that most waiting tickets come after is first, then the one that landed first |
| third | a lane that stopped: nobody works in it, and its ticket has not landed or its pull request failed a check or conflicts | go back to its session, or open one |
| last | a finished lane | `close` it, once its session is closed |

What is not for you to do now it lists apart: a failed check or a conflict that a session is at work on, or
whose lane is not in this clone, and pull requests whose checks still run. When nothing waits, it names the
tickets that are ready to start. When it cannot read something, such as the sessions, it says so and goes on
with the rest. Only when your remote cannot be reached does it give nothing, with exit 4.

Some things it cannot know, or leaves out:

- A question the agent asks in plain text ends her turn, so that lane is listed as one that stopped.
- It sees the sessions of one Claude account, the one your shell uses (`CLAUDE_CONFIG_DIR`). A lane at work
  under another account looks as if it had stopped. In Claude Code's sandbox it sees none, and says so.
- When a check has just failed, the lane can be listed as stopped for a minute, until its `watch` wakes it.
- `start` opens no session on a ticket whose pull request is open, so for one of those `next` has you open
  Claude Code yourself. That session runs under your own settings, not under the lane policy.
- It does not list a draft as a pull request to merge. A failed check or a conflict on one is still listed.
- It does not list a lane whose ticket has merged but which still holds a file or a commit of its own.
  `close <lane>` refuses such a lane, and says why.

## Closing a lane

Once a lane's pull request has merged, close its session and run `npx bmad-lanes@<version> close <lane>`
in the main checkout. It deletes the lane's worktree, the branch of each ticket the lane landed, here
and on origin, and the npm and uv caches `start` made for it. Without a name it does that for every
finished lane, and says of each other one why it stays. `--dry-run` prints what would go.

`close` refuses, with exit 3, a lane that would lose something:

- a ticket the lane claimed has not landed, or landed by hand, so that its claim records no commit;
- a commit in the lane is neither on `main` nor in what landed, such as a late fix;
- a file is not committed. What `git status` hides counts too, such as an edit to a file marked
  `skip-worktree`, or a file in the folder of a submodule the lane never initialised;
- a rebase, merge or cherry-pick is stopped halfway in it;
- another worktree lies inside the lane's, one of its branches is in use in another checkout, or its
  worktree is locked;
- the pull request of one of its branches is still open;
- a Claude Code session is open in it, or `close` could not find out.

It says what would settle each of these, and gives the commands that remove the lane anyway. `close`
has no option to force it.

Files git ignores, such as `node_modules/` or a `.env`, go with the worktree, and `close` lists them. A
branch on origin stays when it has moved since the lane landed it, as "Update branch" on the pull request
makes it do, when GitHub could not list its open pull requests, or when you had deleted your own copy of
it already. `close` says so each time. git does not remove a worktree in which a submodule was
initialised, so there `close` stops with exit 1, and says how to remove the lane by hand.

It sees the sessions of the Claude account your shell uses (`CLAUDE_CONFIG_DIR`), as `start` does, and
says which account that was. Close a lane from the account it runs under. Run it in a terminal of your
own: in Claude Code's sandbox the sessions are hidden, and `close` refuses.

## Several accounts

A lane runs as the Claude account and the GitHub account of the shell that ran `start`.
`CLAUDE_CONFIG_DIR` picks Claude Code's configuration folder and `GH_CONFIG_DIR` gh's, so each
account gets folders of its own: sign each Claude folder in once, with the browser already signed
in to that account, and install the `lanes` plugin in each. A `use-<account>` command in your shell
that exports both variables for the current terminal then makes a `start` typed after it run its
lane under that account. For an organization whose repositories belong to another GitHub account,
git can follow the repository instead of the terminal: a `url.insteadOf` rewrite with a credential
helper for that account, and an `includeIf "hasconfig:remote.*.url:..."` for its commit email.
`/lanes:accounts` walks through the setup and shows each change before it makes it, and
`start --dry-run` prints the accounts a lane would use.

## Holding a ticket back

To keep lanes off a ticket while something outside the plan is undecided, mark it `blocked` in the
plan, with the reason, and land that on `main`:

```bash
uv run _bmad/method/scripts/tickets.py mark <initiative> 2.1 blocked --blocked "a decision on tax"
```

`claim` then refuses it, with `--human` too, and gives the reason. To lift the hold, run the same
command with `ready-for-dev` and no `--blocked`, and land that. Both are planning, so each goes in a
pull request of its own that needs no claim, and the ticket gate asks only that it contain `main`.

## How your project releases

Lanes takes a ticket to `main` and stops there. How `main` reaches the people who use it is your
project's own process, and it decides how to run lanes. Start with one question: what does a merge
to `main` set off?

| What a merge to `main` does | Such as | How to run lanes |
|---|---|---|
| It goes live, and that is fine | a web app, an internal service | As they come: each ticket ships when it merges. Keep unfinished work behind a feature flag |
| Nothing, until you publish a version | an npm package, a command-line tool | Let tickets merge unreleased, and raise the version in a pull request of its own ([below](#releasing-several-tickets-at-once)) |
| It ships, and users must not get it untested | a plugin marketplace that syncs from `main` | Keep two copies on `main`, stable and preview. Tickets change the preview, and a release copies it over stable |
| Nothing: releases are cut from a branch | a mobile app, a scheduled release | Build on `main`. Cut the branch from it, make each fix on `main` too, and copy it to the branch by hand |
| It is one of several versions you support | software installed at customers | Lanes build the newest version only. Patch the older ones on their branches by hand |

With a stable and a preview copy:

- Raise the preview's version once for each release candidate, not in every ticket. Two lanes that
  each raise it claim the same number, so that rule keeps you to one lane at a time.
- After a candidate goes out, change the version once more, to one that says it is in progress. The
  tickets that land next share it, and a candidate's number then means that candidate and no other
  build.
- Decide how an urgent fix reaches the stable copy without everything in the preview, and let your
  checks allow it.
- Where the platform can follow a branch or a tag, two of those can do the work of two copies.

Write the answer in your `AGENTS.md`, outside the section bmad-lanes owns, so that every lane knows
what its merge sets off and who raises the version. `/lanes:setup` helps you find it.

### A new project, or one that changes

A project nobody uses yet has nobody to surprise, so don't settle this early. Take the first row for
something you host and the second for something people install, and write in `AGENTS.md` that it is
the starting point. Look again when one of these happens:

- Somebody outside the project starts to rely on it.
- A merge would change something under a person who did not expect it.
- You need to fix what is released without shipping everything merged since.
- Two versions have to be worked on at once.

Lanes keeps no setting for any of this, so changing your mind changes your project and not
bmad-lanes:

1. Make the change in one pull request: the lines in `AGENTS.md`, any check on the version, and the
   workflow that deploys or publishes. To start keeping a stable and a preview copy, make the stable
   one from the last release, not from `main`.
2. Merge it right after a release, when `main` holds the least unreleased work.
3. Open lanes can carry on. Each has to merge `main` in before it lands, and gets the new rules then;
   tell a lane whose ticket raises the version, or changes a folder that moved.

The first four rows are cheap to move between. Supporting several versions is the one to put off,
since lanes build only the newest.

## Releasing several tickets at once

Every lane starts from `origin/main` and lands there, and no setting changes that. A ticket counts as
landed once it is on `main`, so one merged into an epic branch would still hold up every ticket that
waits on it. To ship several tickets as one build, let them merge to `main` unreleased and make the
release a pull request of its own:

1. A lane's pull request leaves the version number and the changelog alone. Two lanes that each edit
   them collide.
2. To release, cut a short branch from `main`, raise the version, write the changelog for what has
   merged since the last release, and open a pull request. It carries no ticket, so the gate asks
   only that it contain `main`: hold other merges until it is in.
3. Publish from that merge, by hand or from a tag. A preview is the same steps with a pre-release
   version, such as `1.3.0-rc.1`.

Before a project works this way, find out what a merge to `main` sets off. A deploy workflow, or a
plugin marketplace that syncs from `main`, may ship the unreleased changes under the old version
number. Make it run on a tag or a new version instead. Where you can't, keep a stable and a preview
copy ([above](#how-your-project-releases)), or let only one lane at a time take a ticket that changes
what ships. If CI demands a new version from every pull request that
touches shipped files, two open lanes claim the same next number, so move that check to the release
pull request.

The cost is that `main` holds work nobody has released yet, and an urgent fix made there ships with
all of it. To ship the fix alone, make it by hand on a branch from the last release's tag, publish from
that branch, and bring the fix to `main`.

To see one ticket running before it merges, deploy its lane's branch to a preview environment, if
your host has them. bmad-lanes takes no part in that.

## Commands

`npx bmad-lanes <command>` sets a project up, starts and closes lanes, and says what needs you; `--help` lists every option.

| Command | What it does |
|---|---|
| `install`, `update` | write, or bring up to date, the files bmad-lanes owns in the project; `--dry-run` shows the changes and writes nothing |
| `protect` | on GitHub, require pull requests and the ticket gate on `main`, and the checks you name with `--require-check` |
| `lane <name>` | make a lane: a worktree in `.lanes/worktrees/<name>`, at a fresh `origin/main` |
| `start <lane> <ticket>` | make the lane if need be, claim the ticket, and open Claude Code on it |
| `close [<lane>]` | take a finished lane down: its worktree, its landed branches and its caches. Without a name, every finished lane |
| `next` | say what needs you first when several lanes run, and how many more wait; `--json` gives each in full |
| `remove-v0` | take bmad-beads-template v0 out of a project ([UPGRADING.md](UPGRADING.md)) |

`.lanes/lanes <verb>` is the coordination command, which `install` writes into the project and pins
to its version; from 1.3.0, `.lanes/lanes --help` lists its verbs.

| Verb | What it does |
|---|---|
| `ready` | lists the tickets ready to start on `origin/main` that no lane holds, and what the others wait on |
| `claim <ticket>` | claims a ticket for this lane and switches to its branch; `--human` claims as a person |
| `heartbeat` | renews this lane's claim when renewal is due, and prints the lane's port |
| `release` | gives the lane's ticket up |
| `land` | pushes the branch, and opens its pull request or marks it ready for review |
| `watch` | waits for news of the lane's landed pull request, prints it and exits |
| `status` | lists every claim and the lane that holds it, and says which landed pull requests conflict with `main` |
| `events` | prints the history of every claim |
| `gate` | runs the ticket gate on a branch, as CI does on a pull request |
| `capabilities` | names the contract version and the verbs this provider supports |

Its exit codes: 0 done; 1 an error; 2 a verb this provider does not support; 3 refused, with the
reason in `reason` (`held`, `not-ready`, `needs-human`, `lost`, `no-claim`, `gate` or `behind`); 4
the shared remote could not be reached, in which case nothing changed.
[src/contract.ts](src/contract.ts) is the specification.

A claim whose pull request waits for review reads `landing`. From 1.5.0, `status` adds `conflicts` to
each of those, and `heartbeat` does to the lane's own:

| `conflicts` | What it means |
|---|---|
| a list of files | the branch conflicts with `main` in these |
| `[]` | the branch merges into `main`, even when it is behind |
| `null` | lanes could not tell: the branch is gone from the remote or could not be fetched, git is older than 2.41, or git found a conflict and named no file. Look at the pull request |

The branch tested is the one on the remote. Like GitHub, the test ignores `.gitattributes`, so it can
list `deferred-work.md`, which `install` has git merge by `union`; merging `main` in the lane then
settles that file by itself. Claude hears of a conflict from `watch`, and when a session starts in that
lane.

`watch` prints its `news` as [above](#after-a-lane-lands), with the names of the failed checks in `checks`
or the files in `conflicts`. `unread` lists what it could not read, of `pull-request`, `checks` and
`conflicts`: without a host (`LANES_HOST=none`) it still tells of merges and conflicts. An outage of the
remote or of GitHub does not end the wait, and `watch` says on stderr when one starts and ends.
`LANES_WATCH_EVERY` sets the seconds between two rounds, 60 by default.

## Limits and trust

- Lanes always start from `origin/main` and land on `main`. A project that gathers stories on an
  epic branch before merging them, or builds two versions of one product at once, cannot use lanes
  that way ([#122](https://github.com/chhudson/bmad-lanes/issues/122) says when that would change).
  "How your project releases", above, has what to do instead.
- Claims coordinate lanes that cooperate. They do not authenticate anyone: a claim is a ref that
  anyone with push access to the repository can write, delete or forge. Everyone who can push is
  trusted, and your review and merge is the control.
- A lane uses your GitHub credentials to claim and to land, and with them can do what your account
  can, such as merge a pull request. The rule that agents never merge is what stops that. Only a
  separate GitHub identity for agents would bound it; ADR 0001 defers one, to be revisited before
  `--loop` runs unattended overnight or a second person joins a project.
- The ticket gate catches mistakes and stale lanes. It does not stop the author of a pull request,
  whose branch can change the workflow that runs the gate.
- Claim expiry trusts each machine's clock, so lanes on several machines rely on their clocks
  agreeing.
- The sandbox of a lane that `start` opened bounds the commands Claude runs. Claude's own file
  tools, hooks and MCP servers run outside it, and its commands can still read most of your files.

[SECURITY.md](SECURITY.md) has the full account: what bmad-lanes writes and runs in a project, what
bounds a lane and what does not, how it sends the GitHub token, and how to report a vulnerability.

## Documentation

| Where | What |
|---|---|
| [docs/adr/](docs/adr/) | the design and why: ADR 0001 is the architecture, and 0002 to 0013 record what changed as it was built and field-tested |
| [SECURITY.md](SECURITY.md) | what bmad-lanes writes and runs, what bounds a lane, the GitHub token, and reporting a vulnerability |
| [UPGRADING.md](UPGRADING.md) | releases that ask for more than `update`, and the move from bmad-beads-template v0.5 |
| [plugin/README.md](plugin/README.md) | the Claude Code plugin |
| [src/contract.ts](src/contract.ts) | the specification of `lanes <verb>`: its arguments, JSON and exit codes |
| [test/README.md](test/README.md) | the acceptance suite, which is also the conformance suite for the contract |
| [docs/release-checklist.md](docs/release-checklist.md) | how a release is made, and a record of each one |
| [AGENTS.md](AGENTS.md) | the protocol for agents working in this repository |

## Working on bmad-lanes

```bash
git clone https://github.com/chhudson/bmad-lanes.git
cd bmad-lanes
npm ci
npm test            # the first run installs BMAD 7.3.0, which needs the network
npm run typecheck
npm run lint
```

The tests need git 2.41 or later, uv and Node 22.18 or later. They build their projects in temporary folders,
with a bare repository as the shared remote, and none of them reaches GitHub. Node runs the
TypeScript in `src/` directly, so `node src/cli.ts <verb>` (the `lanes` command) and
`node src/bmad-lanes.ts <command>` try a change in a BMAD 7 project's git checkout without a build;
`npm run build` compiles `dist/` for the package.

| Folder | What it holds |
|---|---|
| `src/` | both commands. `lanes` is `cli.ts`, `verbs.ts` and `watch.ts`, with `claims.ts` for the claim refs, `bmad.ts` for `tickets.py` and `github.ts` for GitHub's API; the installer is `bmad-lanes.ts`, with `install.ts`, `protect.ts`, `worktree.ts`, `start.ts`, `close.ts` and `next.ts` |
| `assets/` | what `install` writes into a project: the gate's workflow, `.lanes/lanes`, the pre-push guard and the marked sections |
| `plugin/` | the Claude Code plugin: skills, and hooks in TypeScript |
| `test/` | the acceptance suite and the tests of each part |
| `docs/adr/` | the decisions |
| `docs/references/` | vendored standards, such as the style checklist prose here is reviewed against |
| `_bmad/`, `.claude/skills/`, `.lanes/` | BMAD 7 and bmad-lanes themselves, installed as in any project: this repository is built in its own lanes |

A change reaches `main` through a pull request whose `test` check passes. The acceptance suite is
v1's definition of done, so weakening a test to make it pass is a design change, and
`src/contract.ts` changes only together with the suite. A change that contradicts an ADR needs a new ADR.
[AGENTS.md](AGENTS.md) has the rest.

## Licence

MIT, see [LICENSE](LICENSE). Vendored material under `docs/references/` keeps its own licence, and so
do BMAD's files; [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) has their notice.
