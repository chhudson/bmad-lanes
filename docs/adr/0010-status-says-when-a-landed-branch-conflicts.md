# ADR 0010: `status` says when a landed pull request conflicts with main

- Status: accepted (2026-12-22), by the merge of its pull request
- Amends: ADR 0002, the contract (`status` and `heartbeat` gain one field on a `landing` claim)
- Evidence: #114, from the field test's retrospective; git's and GitHub's documentation, and probes
  with git 2.54, both 2026-12-22

## Context

A lane lands its pull request and stops. Another pull request merges, and the first now conflicts
with main. Nothing in lanes says so: the claim still reads `landing`, since its pull request is open
(ADR 0003). In the field test a person noticed it on GitHub and carried the message into the lane.

Three facts shape the answer:

- **A landed lane is idle.** The plugin calls `heartbeat` when a session starts or resumes, and after
  tool calls while Claude works. A session that has finished makes none, so nothing `heartbeat` says
  can reach it until a person goes back to it.
- **Git can tell, with no host.** `git merge-tree --write-tree` merges two commits without touching
  a checkout or an index, exits 1 on a conflict and names the files (git 2.38 or later).
- **GitHub and git can disagree.** GitHub Support says GitHub does not read a repository's
  `.gitattributes` when it merges (quoted in its community discussion 9288, still open). `install`
  writes `deferred-work.md merge=union` there. Two lanes that both add to that file merge cleanly in
  git and conflict on GitHub. In a probe, `merge-tree` called such a pair clean, and called it a
  conflict once it was given an empty tree to read attributes from (`git --attr-source`, git 2.41 or
  later).

## Decision

**The person is told, where they already look.** For each `landing` claim, `lanes status` tests
whether its branch, as it is on origin, merges into origin/main, and reports `conflicts`:

- a list of files: it does not merge, and these are why;
- an empty list: it merges;
- `null`: lanes could not tell, because the branch is gone from origin or git is too old. Not knowing
  is never reported as clean, and never fails `status`.

Claims in other states have no such field. `/lanes:status` puts conflicting claims first.

**The test ignores `.gitattributes`,** so that it answers for the host that merges least. A file that
only union would merge is reported, and merging main in the lane then settles it without help.

**The lane is told when somebody returns to it.** `heartbeat` reports the same field for the lane's
own `landing` claim, and the plugin's session-start message says that the pull request conflicts and
how to clear it. That message gives the number of files and not their names: the branch's author
chooses those, and the hook puts only fixed text and checked fields in front of Claude.

**The way out is the one `behind` already has:** merge origin/main into the branch, resolve the
conflict as part of the story, rerun its tests, and run `.lanes/lanes land` again.

**Nothing happens by itself.** A conflict does not change the claim's state, lapse it, or offer the
ticket to another lane, and no session wakes. The gate is unchanged.

`CONTRACT_VERSION` stays 1: a field is added, and nothing that was there changes. It is a minor
release.

## Consequences

- Somebody still has to look: `status` answers when it is asked, and sends no notice.
- `status` fetches the branch of each `landing` claim, and `heartbeat` its own.
- Two landed pull requests that conflict with each other but not with main are reported only once
  the first has merged.
- A provider of the contract has to pass new cases in the suite: a conflict, a clean branch, a file
  that only union merges, and a branch that is gone.
- A pull request that is behind main but merges cleanly is not reported. That is the normal state of
  a waiting one, and GitHub's "Update branch" settles it.

## Alternatives considered

| Alternative | Outcome |
|---|---|
| GitHub's `mergeable`, through the host adapter, as #114 suggested | rejected: a new operation for every host. GitHub computes it in the background, answers `null` until it has, and documents it on single pull requests, so it means a request for each one and then asking again |
| a session that stays awake and fixes conflicts as they appear | not built: it draws on the person's Claude plan for as long as the pull request waits. Claude Code has `/steward` for this, typed by a person. Its documentation asks for `gh`, and for auto mode and an HTTPS remote when the sandbox is on; `gh`'s network calls fail in a lane `start` opened on macOS (ADR 0007). Measured there on 2026-12-22 (UTC, #113) with Claude Code 2.1.354: `/steward` found the pull request and git fetched, but `gh pr view` and `gh pr checks` failed, so it could read no checks, and said so. bmad-lanes points no one to it in a lane. Whether it can clear a conflict there with git alone is not measured |
| let the claim lapse when its branch conflicts | rejected: the work is finished, and another lane would take over a ticket that needs one merge |
| report it from `heartbeat` alone | rejected: an idle session never asks |
| read `.gitattributes`, as a merge in the lane does | rejected: `status` would call clean a pull request that GitHub refuses to merge |
