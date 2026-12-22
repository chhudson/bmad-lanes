---
description: Set this BMAD 7 project up for bmad-lanes, or update it. Writes the ticket-gate workflow, the lanes command, and sections of AGENTS.md, BMAD's rules.toml, .gitattributes and .gitignore.
argument-hint: "[update]"
disable-model-invocation: true
---

1. Check this is a git checkout with BMAD 7 set up: `_bmad/method/scripts/tickets.py` exists.
   If not, stop and say BMAD comes first (`npx bmad-method install`, then its setup).
2. Pick the command: `update` when `.lanes/installed.json` exists, else `install`. Run
   `npx --yes bmad-lanes@latest <command> --dry-run` and show the user every planned change and
   note. Ask before writing anything.
3. Run it again without `--dry-run`. If it refuses (exit 3), show which files and why. Use
   `--force` only when the user says so, after telling them it replaces edits made by hand.
4. Tell the user what comes next. Commit the files on a branch and land it through a pull
   request: the pre-push guard refuses pushes straight to main. Once the workflow is on main,
   `npx bmad-lanes@<version> protect` makes the ticket gate a required check on GitHub; add
   `--require-check <name>` for the project's own test check. Run `protect` only when the user
   asks, since it changes the repository's settings.
5. If the run warned that nothing in CI runs the project's tests, say so plainly: the gate checks
   the ticket, not the code. Offer to plan a ticket for a test workflow, held to the bar in the
   bmad-lanes README ("Setting up a project"), rather than writing one now.
6. After an `install`, when the project's `AGENTS.md` does not say how it releases, or when the user
   says that has changed, settle what a merge to main sets off, since that decides how to run lanes. Look first: deploy and publish
   workflows, a `.claude-plugin/marketplace.json`, `package.json`, a release guide, tags. Say what
   you found and which of these fits, and ask the user to confirm:
   - a merge goes live: tickets ship as they merge;
   - a version is published by hand or from a tag: tickets leave the version alone, and a release
     pull request raises it;
   - a merge ships, and users must not get it untested: a stable and a preview copy, with the
     preview's version raised once for each candidate;
   - releases are cut from a branch: lanes build on main, and fixes are copied to the branch by hand;
   - several old versions are supported: lanes build only the newest.
   The bmad-lanes README, "How your project releases", has the detail
   (https://github.com/chhudson/bmad-lanes#how-your-project-releases). Point out a check that makes
   every pull request raise the version: it keeps the project to one lane at a time. Then offer to
   add three lines to `AGENTS.md`, outside the marked section: what a merge sets off, who raises the
   version and when, and how an urgent fix ships. Change no workflow or release script here.
   If nobody uses the project yet, or the user does not know, do not press for an answer. Suggest the
   first for something they host and the second for something people install, and write it down as the
   starting point, to look at again when somebody outside the project starts to rely on it. If the
   user is changing approach, the README's "A new project, or one that changes" has the steps.
