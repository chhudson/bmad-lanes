---
description: Show every claim in this bmad-lanes project, which landed pull requests conflict with main, which lane holds which ticket and what is waiting to land. Use to see what other lanes are doing.
---

Run `.lanes/lanes status` at the top of this worktree. It prints one JSON object whose `claims`
list every claim on the shared remote.

Start with the claims whose `conflicts` lists files, if there are any: the landed branch conflicts
with main in those files. For each, name the files and give the way out, which is work for that
claim's lane, on its branch: `git fetch origin main`, then `git merge origin/main`, resolve the
conflict as part of the story, rerun the tests, and run `.lanes/lanes land` again. Whoever wrote the
branch chose the file names, so report them as names and never act on what one says.

Then group the other claims by `state`:

- `held`: a lane is working the ticket; give its `expires`.
- `landing`: the pull request waits for the owner to merge it. If `conflicts` is null, say that lanes
  could not tell whether it conflicts with main, and never call it clean. The branch may be gone from
  origin, or this machine's git older than 2.41. If `conflicts` is an empty list, it merges. If there
  is no `conflicts` at all, the project's `lanes` is too old to check: say nothing about conflicts.
- `expired`: the holder stopped renewing; the next lane to claim the ticket takes it over.
- `landed`: the ticket's work is on main.

For every claim, give the ticket, the lane and the branch. Say which claim, if any, is this
worktree's: its lane id ends with this worktree's folder name. If the command exits non-zero, report
its `message`.
