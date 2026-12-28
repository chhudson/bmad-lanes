# The acceptance suite

#87's acceptance scenario, and the tests ADR 0001 lists for each objective, as one suite. It is
v1's definition of done: step 4 of the plan builds what makes it pass. It is also the
conformance suite for the `lanes` contract (`src/contract.ts`), which an add-on provider must
pass unchanged.

```bash
npm test             # builds the BMAD test project on first run, then runs everything
npm run typecheck
npm run lint
```

CI runs all three on every pull request into main and every push to main, on Node 22
(`.github/workflows/test.yml`). Main's branch protection requires the check that job reports,
`test`.

Needs Node 22.18 or later (it runs TypeScript directly), `uv`, and git 2.41 or later, which the
conflict tests get real answers from. The first run needs the network: it installs BMAD 7.3.0
headlessly into `node_modules/.cache/bmad-lanes-test/` and caches `tickets.py`'s one dependency in
uv. Later runs are offline.

## What runs

Every test builds its own world in a temporary folder: a bare repository as the shared remote,
the owner's checkout with BMAD and a two-initiative plan (`support/fixture.ts`), lanes as
linked worktrees, other machines as separate clones, and CI runners as fresh clones with no
personal config. Nothing reaches a forge: `LANES_HOST=none`, and every `GH_*` and `GITHUB_*`
variable is stripped from the environment the tests run `lanes` in.

| File | #87 objective (ADR 0001, "Objectives and their tests") |
|---|---|
| `harness.test.ts` | none: shows the world is what the tests assume, and that the race checker sees a broken lock |
| `acceptance/scenario.test.ts` | the scenario end to end: two agent lanes and one human, a dependency pair, an agent killed mid-claim, two landings that conflict |
| `acceptance/readiness.test.ts` | 1, one plan; 3, honest readiness |
| `acceptance/claims.test.ts` | 2, atomic claims |
| `acceptance/gate.test.ts` | 5, ordered landing |
| `acceptance/contract.test.ts` | 6, visibility (the `lanes status` half); 9, add-on seam |
| `acceptance/conflicts.test.ts` | none of #87's: ADR 0010. `status` and `heartbeat` say when a landed branch conflicts with main and in which files, a file that only `merge=union` would merge among them; that it merges; or that they cannot tell, as when the branch is gone from the remote |
| `acceptance/watch.test.ts` | none of #87's: ADR 0013. `watch` waits, changing no claim, until the lane's landed ticket is built on main or its branch conflicts with main, and says which, with what it could not read; it does not wake for a branch that is only behind, waits through an outage once the remote has answered, and refuses a lane with nothing landed |
| `acceptance/hitl.test.ts` | the human gates in ADR 0001's table: BMAD's `hitl`, `plan_checkpoint` and `done_checkpoint` reach every ticket, and only a person (`--human`) claims a `hitl` ticket |
| `workflow.test.ts` | not in the conformance suite: the ticket-gate workflow the installer writes (`assets/github/workflows/lanes-gate.yml`) and this repository's CI (`.github/workflows/test.yml`, whose job must stay `test`), checked against GitHub's hardening rules, each check shown to catch a planted mistake, and run through `actionlint` when it is installed |
| `installer.test.ts` | not in the conformance suite: `bmad-lanes install`, `update` and `protect` in a test world's checkout, `protect` against the fake GitHub |
| `bmad-rules.test.ts` | not in the conformance suite: the installed `rules.toml` section passes BMAD's own `resolve_customization.py --check` for every customisable skill and resolves into the developer agent, whose rendered instructions claim before a build, review a high-risk ticket at `high`, land after its commit and watch the pull request, and into code review and the old build skills; a team's rules survive; the `.gitattributes` line merges two lanes' `deferred-work.md` without a conflict, beside a control file that conflicts |
| `lane-setup.test.ts` | not in the conformance suite: `bmad-lanes lane` makes a worktree that claims, builds and lands; the pre-push guard refuses pushes to main and to claims from every worktree of the clone, lanes still works, a script a branch carries never runs on push, and a pre-push hook of the project's own is left alone |
| `lane-id.test.ts` | not in the conformance suite: a lane keeps its claim when its machine's name, and so its id, changes |
| `plugin.test.ts` | not in the conformance suite: the Claude Code plugin passes `claude plugin validate --strict` (skipped without the CLI); its version matches the package's; every command an agent is told to run exists; no skill pre-approves a checkout file; the hooks never run one; the session-start and renewal hooks in test worlds |
| `help.test.ts` | not in the conformance suite: `lanes --help` and `-h` print this provider's usage as text, naming every verb of the contract, and a verb lanes does not know, or none, still exits 2 with one JSON object, whose message points to `--help` |
| `proc.test.ts` | not in the conformance suite: a child process that exits without reading its input does not take lanes down |
| `package.test.ts` | not in the conformance suite: the packed npm package, installed the way the gate's workflow installs it, and both binaries run from `node_modules` |
| `workflows.test.ts` | not in the conformance suite: how this provider reads a project's workflows to warn that nothing runs its tests on pull requests (ADR 0006) |
| `start.test.ts` | not in the conformance suite: `bmad-lanes start` (ADR 0007) with stubs of `claude`, `gh`, `npx`, `herdr-app`, `tmux` and `osascript` first on PATH (`support/stubs.ts`), so no test opens a real session or terminal: the pinned version, the accounts before the claim, refusals that open nothing, a lane whose session is still running (ADR 0011), each terminal's command line, what `start` says when macOS has not let the shell's app control iTerm or Terminal, the lane policy, `--loop`, `--dry-run`, and `lanes` in a lane whose snapshot cache it cannot write |
| `close.test.ts` | not in the conformance suite: `bmad-lanes close` (ADR 0013), with the stubs of `start.test.ts`: a landed lane goes whole, here and on origin, also once main has changed the same lines; each refusal (an open claim, a landing with no commit recorded, an unlanded commit, a loose file whatever hides it, a stopped rebase, a worktree inside, an open pull request, a session, a list of sessions it cannot rely on, work that starts in the lane meanwhile) leaves everything as it was; a branch that moves meanwhile keeps its new commit; a removal that fails says what is left; and no hook or file system monitor a lane carries runs |
| `next.test.ts` | not in the conformance suite: `bmad-lanes next` (ADR 0013), with the stubs of `start.test.ts` and the fake GitHub: each kind of item, their order and the way each says to go on; which pull requests are to merge, by draft flag, checks, conflicts and main; whose work a failed check is; what it says when it cannot read the sessions, the host, a conflict or a lane; pull requests that open or merge while it reads; names that read as instructions; and that it changes nothing |
| `objects.test.ts` | not in the conformance suite: how this provider writes the files it runs out of the clone's git store (`src/objects.ts`), with trees made by `git hash-object --literally`: a tree that names an entry twice, also as macOS compares names, and a symlink that points anywhere but down from its folder, are refused |
| `land-advice.test.ts` | not in the conformance suite: what this provider's `land` tells a lane whose branch is behind main, including after the owner pressed "Update branch" (ADR 0005) |
| `landed.test.ts` | not in the conformance suite: with a `uv` that always fails first on PATH, `heartbeat`, `land`, `release` and `status` fail rather than read a landed claim as `landing`, and an initiative whose folder is not on main has nothing landed there, BMAD not run for it, nor for a claim naming a folder of main outside the plan; an initiative named by its path from the project root, or under an output folder written with a trailing slash, is still found (ADR 0006) |
| `conflicts.test.ts` | not in the conformance suite: how this provider tests a landed branch against main (ADR 0010), some of it with a stand-in `git` first on PATH: a git older than 2.41, a branch it cannot fetch and a conflict in which git names no file all read null, a union merge in the person's own git attributes or config hides nothing, nor do their rename settings, and no ref is left behind |
| `containers.test.ts` | not in the conformance suite: which top folders of a BMAD plan this provider reads as ticket containers, as BMAD's `tickets.py` does: `program-`, `initiative-` and `epic-` folders, not the record BMAD's migration leaves (`migration-v6-v7/`) |
| `github.test.ts` | not in the conformance suite: this provider's GitHub adapter, against a fake GitHub on 127.0.0.1 (`support/fake-github.ts`): `land`, the token rules, and the pull request list that ends a closed landing (ADR 0003) |
| `watch.test.ts` | not in the conformance suite: what this provider's `watch` reads from GitHub, against the same fake: a closed pull request, also one that merges between two reads; the checks that failed on the newest commit, by the newest run of each; what the token may not read; one round of questions an interval, also through an outage; and no snapshot of main left behind in a lane that may not write the cache |
| `acceptance/objectives.test.ts` | 6's pull request half and 7, upgrade path: `todo`, checked outside this suite |

Objective 4 (parallel lanes) is in the scenario: ports, worktrees, and a conflict confined to
code. Objective 8 (evidence) is checked wherever `lanes events` is read.

## Knobs

| Variable | Effect |
|---|---|
| `LANES_CMD` | The provider under test: a path, or a JSON array such as `["node","/path/cli.js"]`. Default: `node src/cli.ts` |
| `LANES_TEST_BMAD_VERSION` | Build the worlds on another BMAD release, as the upstream canary will |
| `LANES_TEST_KEEP=1` | Keep each world's folder after its test, and print where |
