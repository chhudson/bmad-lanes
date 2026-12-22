---
title: 'Status says when a landed pull request conflicts'
type: feature
ticket: '1'
created: '2026-12-21'
status: built
baseline_revision: '998cbee722abcbabeb73f4494bdbf9507a62e0f7'
route: full
route_source: auto
risk: medium
review: quick
review_source: pinned
lenses_ran: [quick]
review_loop_iteration: 0
followup_review_recommended: false
context: ["docs/adr/0010-status-says-when-a-landed-branch-conflicts.md", "_bmad-output/backlog/story-status-says-when-a-landed-pull-request-conflicts.md", "AGENTS.md", "test/README.md"]
warnings: ["oversized"]
deferred: []
---

<intent-contract>

## Intent

**Traces:** REQ-01 to REQ-20 of the story file (its `covers`, `invariants` and `okrs` are empty)

**Problem:** A lane lands its pull request and goes idle. When another merge makes that pull request conflict with main, nothing in lanes says so until a person notices it on GitHub.

**Approach:** `lanes status`, and `heartbeat` for the lane's own claim, test each `landing` claim's branch on origin against origin/main with `git merge-tree`, ignoring `.gitattributes`, and report `conflicts`: a list of files, an empty list, or null for "could not tell". The plugin's session-start message gives the count and the way out, and `/lanes:status` puts conflicting claims first.

## Boundaries & Constraints

**Always:**
- A claim's state, lease and generation, the claims `ready`, `claim` and `land` print (a refusal's `holder` too), the ticket gate, and `CONTRACT_VERSION` (1) stay as they are.
- Exit 4 stays when origin cannot be reached for main and the claims.
- The lane's checkout and index are never touched.
- Null is never reported as clean, and never makes a verb fail.
- Test first: write each test, run it, see it fail for the expected reason, then write the code. Record each red run in Implementation Notes. Never weaken, skip or delete a test.

**Never:**
- Wake a session, send a notice, name `/steward`, or report a pull request that is behind main but merges cleanly (ADR 0010).
- Use GitHub's `mergeable`, add a host operation, or change the renew hook.
- Edit `.lanes/`, `_bmad/`, `.claude/skills/`, the marked Lanes section of `AGENTS.md`, the version, or `docs/release-checklist.md`.
- Commit, push or land from the implementing subagent: leave the changes in the working tree.

## I/O & Edge-Case Matrix

| ID | Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----|----------|--------------|---------------------------|----------------|
| REQ-01 | Conflict | Two lanes land changes to one line of `app/cart.ts`; the first merges | Second claim: `conflicts: ["app/cart.ts"]` | None |
| REQ-02 | Clean | A landed branch behind main that merges | `conflicts: []` | None |
| REQ-03 | Union only | Main's `.gitattributes` has `deferred-work.md merge=union`; both sides append to it | `deferred-work.md` in `conflicts`, though `git merge` in the lane is clean | None |
| REQ-04, REQ-07 | Branch gone | The landed branch is deleted from origin, beside a second claim | `conflicts: null`, both claims listed | Exit 0 |
| REQ-05, REQ-07, REQ-10 | Old git | A stub git that says 2.40 and refuses `--attr-source` as 2.40 does | `conflicts: null` from both verbs | Exit 0 |
| REQ-06, REQ-07, REQ-10 | Fetch fails | A stub git that fails the fetch of one claim's branch, beside another landing claim | Null for that claim, the other still tested; null from `heartbeat` | Exit 0 |
| REQ-08 | Other states | A held, a lapsed, a landed claim, and one whose pull request was closed | No `conflicts` key | None |
| REQ-09, REQ-11, REQ-12 | One lane's life | Building, then landed in conflict, then main merged in and landed again | `heartbeat`: no key, then the file, then `[]`; `status` agrees | None |
| REQ-13, REQ-14, REQ-15 | Session told | The session-start hook in the conflicting lane | The number of files and the four steps; no file name from the branch | None |
| REQ-16 | Nothing to say | `conflicts` absent, null or empty | The 1.4.0 message, word for word | None |

</intent-contract>

## Code Map

- `src/contract.ts` -- the specification. `Claim` (line 146) gains `conflicts?: string[] | null`, documented there. No other type changes.
- `src/verbs.ts` -- `status` (450) and `heartbeat` (334) are the only verbs that add the field. Reuse `branchOnOrigin(lane, branch, as)` (302): it fetches a branch through a ref it removes again, returns undefined when origin lacks it, and throws on any other failure. `mainSha(lane)` is origin/main as the verb's own `sync` left it.
- `src/claims.ts` -- `write` (178) makes the empty tree with `git mktree`; share that as an exported helper instead of repeating it. `view` (222) serves every verb, so it must not gain the field. `NS` is the worktree's own ref namespace.
- `src/git.ts` -- `Git.run` never throws on a non-zero exit. It takes `env`.
- `plugin/hooks/session-start.ts`, `plugin/hooks/lib.ts` -- the message, and `checked()`, which validates claim fields. Fixed text and checked fields only.
- `plugin/skills/status/SKILL.md`, `plugin/README.md`, `README.md` ("What you need", "How it works" step 4, the verb table), `assets/agents-section.md` (the paragraph on `status`, line 46), `SECURITY.md` ("What the Claude Code plugin runs"), `test/README.md` (the file table).
- `test/support/shapes.ts` -- `checkClaim` is used for every verb's claims. `test/support/world.ts`, `lanes.ts`, `views.ts`, `fixture.ts` -- worlds; `T.totals` and `T.badge` edit one line of `app/cart.ts`; `lanes(dir, env, args)` takes another environment.
- `test/sync.test.ts:105` and `test/landed.test.ts:20` -- how tests put a stub first on PATH. Use no `mktemp` in a stub (see Verification). `test/plugin.test.ts:316` -- a stand-in `lanes` that prints a fixed heartbeat reply.

## Tasks & Acceptance

**Execution:**
- [x] `test/support/shapes.ts` -- in `status` and `heartbeat`, a `landing` claim must have `conflicts`, null or an array of non-empty strings; every other claim, in every verb and refusal, must have no such key -- the whole suite then checks REQ-08 and the unchanged verbs.
- [x] `test/acceptance/conflicts.test.ts` (new, conformance: no stubs, only git and `lanes`) -- REQ-01 to REQ-04, REQ-07 to REQ-09, REQ-11, REQ-12. Also: `status` and `heartbeat` run at once in the conflicting lane all name the file; that lane's HEAD, index and files stay as they were; its generation does not move.
- [x] `test/conflicts.test.ts` (new, this provider only) -- REQ-05, REQ-06, REQ-10 with stub gits; a `merge=union` line in the person's own `core.attributesFile` does not hide a conflict; a conflict in which git names no file (one side splits a folder's files between two new folders, the other adds a file to the old one) is null, not `[]`; no ref is left under `refs/worktree/lanes/conflicts/`.
- [x] `test/github.test.ts` -- in the closed-pull-request test, assert that the expired claim has no `conflicts` key.
- [x] `test/plugin.test.ts` -- REQ-13 to REQ-15 in a real conflicting lane; REQ-16 with a stand-in `lanes`, comparing the whole message with the 1.4.0 text written out in the test; file names that read as instructions, in a stand-in's reply, never reach the output; a `conflicts` that is not a list of strings says nothing.
- [x] `src/contract.ts`, `src/claims.ts`, `src/verbs.ts` -- the field and the test behind it, as Design Notes say.
- [x] `plugin/hooks/lib.ts`, `plugin/hooks/session-start.ts` -- the count and the extra line.
- [x] `plugin/skills/status/SKILL.md` -- conflicting claims first, with their files and the way out; null reads "lanes could not tell", never clean; an older `lanes` has no field, and then the skill says nothing of conflicts.
- [x] `README.md`, `assets/agents-section.md`, `plugin/README.md`, `SECURITY.md`, `test/README.md` -- what the three values mean, that the check needs git 2.41 or later while the rest of lanes does not, what the hook now says, and the two new test files. Review the prose against `docs/references/style/anti-ai-slop/README.md`.

**Acceptance Criteria:**
- REQ-17: WHEN `/lanes:status` reports claims, it shall list the conflicting ones first.
- REQ-18: WHEN a claim's `conflicts` is null, `/lanes:status` shall say that lanes could not tell.
- REQ-19: The README, the contract and the Lanes section `bmad-lanes install` writes shall say what a list, an empty list and null mean.
- REQ-20: The README shall name git 2.41 as the version this check needs.

## Implementation Notes

Facts checked while planning, 2026-12-22 UTC:

- `git merge-tree --write-tree` touches neither checkout nor index; exits 0 when clean, 1 on a conflict, anything else on an error; `--name-only` lists each file once and `-z` leaves names unquoted. Its manual warns against reading an empty file list as clean. Source: git 2.54's own manual, and probes with git 2.54.0.
- Exit 1 alone does not mean a conflict. In a probe it also came with "not something we can merge" and no output, and a split folder rename exits 1 naming no file.
- `--attr-source` replaces only the worktree's `.gitattributes`. In probes, `merge=union` in `core.attributesFile` or in `.git/info/attributes` still merged the file; `-c core.attributesFile=/dev/null` turned the first off. Nothing turns off the second.
- `--attr-source` came in git 2.41: GitLab's account of the 2.41 release by the option's author, and the commit that added it (44451a2e, 2023-05-06), which falls between 2.40.0 (2023-03-12) and 2.41.0 (2023-06-01) on git-scm.com. git's own release notes could not be fetched. An unknown global option exits 129 (probe). No git older than 2.54 was run.
- A claim's `branch` comes from the shared remote. As an argument of `git fetch`, crafted names (`main:refs/heads/x`, `*`, an empty one, `../`, a space, a newline) were all refused as invalid refspecs, and wrote no ref.

Red runs, 2026-12-22 UTC, each before the code it checks:

- `test/acceptance/conflicts.test.ts`: 5 of 6 failed with `contract shape: status.claims[n].conflicts should be null or an array on a landing claim, got undefined`. The sixth (held and lapsed claims have no such field) passed, since no claim had the field yet.
- `test/conflicts.test.ts`: 5 of 5 failed with the same message. The controls inside them held first: with `merge=union` in `core.attributesFile`, plain `git merge-tree` exits 0 on the conflicting pair, and the split folder makes it exit 1 with nothing after the tree id.
- `test/plugin.test.ts`: the real conflicting lane failed on `/conflicts with main in 1 file,/`, and the injected file names on the missing third line. The 1.4.0 message test passed against the unchanged hook, which shows that its text is 1.4.0's.
- `test/github.test.ts`: the new assertion on the expired claim passed before the code, for the same reason as the sixth test above.

Tests that could not be red first, and guards worth seeing fail, were run against a planted fault, which was then removed. Each went red:

- `core.attributesFile` left as the person has it: the test of the person's own attributes.
- `--attr-source` dropped: the `merge=union` test and the old-git test.
- exit 1 with no file read as `[]`: the split-folder test.
- one fixed ref in place of one per call: the calls-at-once test and the no-ref-left test.
- expired claims tested too: the closed-pull-request test and the lapsed-claim test.
- the hook counting null or a string: the 1.4.0 message test.

Decisions and surprises:

- `status` tests the claims against origin/main as last fetched (`mainSha`, read for each claim). `heartbeat` does the same, so one function serves both.
- A `conflicts` on a claim that is not `landing` is ignored by the hook, as the contract gives it to no other.
- The names reach Claude through `lanes status` and `/lanes:status`, though not through the hook. `lanes heartbeat` prints them too. The skill and the Lanes section say to take them as names and act on none, and `SECURITY.md` says so.
- The plan's command missed one setting: `merge.default=union` in a person's own git config made `merge-tree` call a conflicting pair clean (probe, git 2.54.0). `-c merge.default=text` turns it off; gitattributes(5) says "text" names the built-in 3-way driver, and a binary file still conflicts with it (probe). The test of the person's own attributes now covers both. Red first: with `[merge] default = union`, `status` gave `[]` and not `["app/cart.ts"]`. The Design Notes give the command as it is now.
- The person's rename settings changed the answer too. With main renaming a folder and the branch adding a file to it, git's defaults exit 1 and name the file; `merge.directoryRenames` as `true` or `false`, `merge.renames=false` or `diff.renames=false` exit 0 (probes, git 2.54.0). git-config(1), as git 2.54 ships it, documents the defaults: `merge.directoryRenames` "Defaults to conflict" and is treated as false when `merge.renames` is false, and `merge.renames` "Defaults to the value of diff.renames", which "Defaults to true". The command now sets `merge.renames=true` and `merge.directoryRenames=conflict`. Red first, in the new test of the person's rename settings, whose control shows plain `git merge-tree` exiting 0: with `[merge] directoryRenames = true`, `status` gave `[]` and not `["core/two.ts"]`; with only `merge.directoryRenames=conflict` added, `[merge] renames = false` still gave `[]`.
- Still not covered: `merge.renameLimit` or `diff.renameLimit` set low. With a limit of 1, and the folder's files renamed and edited as well, the same kind of pair exits 0 (probe, git 2.54.0). git's default is 7000.
- A call killed between its fetch and its clean-up leaves its ref under `refs/worktree/lanes/conflicts/`, and nothing removes it later.
- In the lane's sandbox only `test/sync.test.ts` "a ticket's first claim works where git speaks another language (#108)" failed, as before this change. `claude plugin validate` passed, though the sandbox refused its calls to api.anthropic.com and a log host.

## Plan Change Log

## Review Triage Log

### 2026-12-22 — Review pass
- verdicts: 5 findings — high 0, medium 1, low 4, false 0, maybe-false 0
- findings:
  - `[medium]` `[patch]` A person's own rename settings change what `conflictsWithMain` answers — confirmed by probe: with a folder renamed on one side and a file added to it on the other, `merge.directoryRenames` as true or false, or `merge.renames=false`, turns exit 1 into exit 0, a false clean. Fixed: the command sets both to git's documented defaults, with a test that was red for each flag, and the doc comment no longer claims too much.
  - `[low]` `[patch]` `heartbeat` prints the branch's file names too, and neither `SECURITY.md` nor the Lanes section said so or warned about it — confirmed in `withConflicts`. Fixed: `SECURITY.md` names both verbs, and the Lanes section says to take the names as names only.
  - `[low]` `[reject]` A call killed during its fetch leaves a ref under `refs/worktree/lanes/conflicts/` — real, but nothing reads that ref, and it pins only commits that origin has or had. It takes a kill in the moment before the ref is removed. A sweep of old refs would need a rule for telling them from a running call's, which is more code than the harm is worth.
  - `[low]` `[patch]` `test/README.md` did not say that the suite now needs git 2.41 — confirmed: the new tests assert the machine's own git's answers. Fixed there and in the README's "Working on bmad-lanes".
  - `[low]` `[patch]` `plugin/README.md` said that the session-start hook "says nothing" when lanes cannot tell — wrong: it still names the ticket. Fixed: it "does not mention conflicts".

## Design Notes

- **No version check.** The command itself needs `--attr-source`, so an older git exits 129 and that reads as null.
- **The command,** in the lane: `git -c core.attributesFile=/dev/null -c merge.default=text -c merge.renames=true -c merge.directoryRenames=conflict --attr-source=<empty tree> merge-tree --write-tree --name-only --no-messages -z <main> <branch>`, with `GIT_ATTR_NOSYSTEM=1`. The person's own attributes, default merge driver and rename settings are off for the reason `.gitattributes` is: the host has none of them.
- **Reading it:** exit 0 is `[]`. Exit 1 with at least one name after the tree id is those names. Everything else is null, including exit 1 with no name.
- **Any failure in the test is null,** a thrown one too: the field must never fail a verb.
- **One ref per call,** `refs/worktree/lanes/conflicts/<random id>`: calls at once in one worktree (an agent's heartbeat, its hook, a person's `status`) would otherwise delete each other's ref and report a false null.
- **One claim after another,** not all at once: a few lanes at most, and parallel fetches contend for a shallow clone's lock.
- **The message:** the two 1.4.0 lines stay as they are, and a third is added when the count is above zero: the count, that `.lanes/lanes status` names the files, then `git fetch origin main` and `git merge origin/main` on the claim's branch, resolve as part of the story, rerun the tests, `.lanes/lanes land` again. Singular and plural both read right.

## Verification

Work from the worktree's top. Run `.lanes/lanes heartbeat` at least every 10 minutes. Slow suites are split below: start the parts at the same time, in one tool call, and wait for all of them.

**Commands:**
- `npm run typecheck` -- expected: exit 0
- `node --test test/acceptance/conflicts.test.ts test/conflicts.test.ts test/plugin.test.ts test/github.test.ts` -- expected: all pass; the narrow loop while working
- The whole suite once at the end, as `node --test --test-concurrency=3 <files>` in four parts at once: (1) `test/acceptance/claims.test.ts`, `test/acceptance/scenario.test.ts`, `test/acceptance/conflicts.test.ts`, `test/conflicts.test.ts`; (2) `test/start.test.ts`, `test/plugin.test.ts`, `test/github.test.ts`; (3) `test/acceptance/gate.test.ts`, `test/acceptance/readiness.test.ts`, `test/land-advice.test.ts`; (4) every other `*.test.ts` -- expected: all pass but the one below
- `claude plugin validate --strict plugin` -- expected: passes

**Known before this change:** in a lane's sandbox on macOS, `test/sync.test.ts` "a ticket's first claim works where git speaks another language (#108)" fails: its stand-in git calls bare `mktemp`, which there ignores `TMPDIR` and is refused. The baseline had 183 tests: 180 passed, 2 are `todo`, and this one failed. Leave the test alone; CI runs it outside the sandbox.

**Manual checks:**
- Read the skill and the documents against REQ-17 to REQ-20.

## Auto Run Result

Status: built

**Summary:** `lanes status` says, for each `landing` claim, whether its branch on origin merges into main: `conflicts` is a list of files, an empty list, or null when lanes could not tell. `heartbeat` says the same of the lane's own claim. A session that starts in a lane whose landed branch conflicts hears in how many files and how to clear it, and `/lanes:status` lists such claims first.

**Files changed:**
- `src/contract.ts` -- `conflicts` on a claim, and what its values mean
- `src/verbs.ts` -- the test behind it, used by `status` and `heartbeat`
- `src/claims.ts` -- the empty tree, now shared
- `plugin/hooks/lib.ts`, `plugin/hooks/session-start.ts` -- the count, and the line that gives it with the steps
- `plugin/skills/status/SKILL.md` -- conflicting claims first, and null is never called clean
- `README.md`, `SECURITY.md`, `assets/agents-section.md`, `plugin/README.md`, `test/README.md` -- the three values, git 2.41, and who chose the file names
- `test/acceptance/conflicts.test.ts`, `test/conflicts.test.ts` -- new; `test/plugin.test.ts`, `test/github.test.ts`, `test/support/shapes.ts` -- extended

**Review:** one quick pass, 5 findings. Four patched (1 medium, 3 low), none deferred. One low rejected: the ref a killed call can leave behind, for the reason in the triage log.

**Follow-up review:** not recommended. No high finding, and one medium.

**Verification:** `npm run typecheck` and `claude plugin validate --strict plugin` pass. The whole suite in the lane's sandbox: 198 tests, 195 passed, 2 `todo`, 1 failed. The failure is the one from before this change ("Known before this change"); the same test, unmodified, passes in the sandbox once a `mktemp` that respects `TMPDIR` is first on PATH.

**The story's open question, whether the suite runs in the sandbox of a lane `start` opened:** yes, but for that one test. The sandbox also refused `www.skills.sh` while the BMAD test project was built, and `api.anthropic.com` and a log host while Claude Code's validator ran. None of them was needed.

**Residual risks:**
- A `merge=union` line in a clone's `.git/info/attributes`, or a rename limit set far below git's default, can still hide a conflict.
- A git older than 2.41 was tested with a stand-in, not a real one.
- Whether GitHub reports a file added to a renamed folder as a conflict, as git does by default, was not checked.
