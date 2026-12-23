---
description: Start a lane on a BMAD ticket, or a lane that builds the ready tickets one after another, in a new terminal. A person starts lanes, since each draws on their Claude usage and works under their GitHub account.
argument-hint: "<lane> <ticket> [--auto | --human] [--terminal <kind>] [--space <name>] [--model <name>] [--dry-run], or <lane> --loop"
disable-model-invocation: true
---

1. Run `git rev-parse --path-format=absolute --git-dir --git-common-dir`. If the two lines differ,
   this session is in a linked worktree, such as a lane's: stop, and say that lanes are started
   from the main checkout, never from inside a lane.
2. Read `version` from `.lanes/installed.json` at the top of this checkout, so the lane is started
   by the bmad-lanes release this project uses. If the file is missing, stop: bmad-lanes is not set
   up here (`/lanes:setup`).
3. If the lane will open in Herdr (`--terminal herdr`, or no `--terminal` and `LANES_TERMINAL` is
   `herdr`) and the arguments have neither `--space` nor `--dry-run`, run step 4's command once with
   `--dry-run` added. Its `space` line gives the space the lane would open in, then any others. When
   it names others, ask the user which one to use, that space first, and add `--space <their pick>`
   in step 4. A release before 1.4.0 prints no `space` line: go on without asking.
4. Run `npx --yes bmad-lanes@<version> start $ARGUMENTS` here. Before it claims, it prints the
   Claude and GitHub accounts the lane will run as: show them to the user. Without `--terminal` it
   uses `LANES_TERMINAL`, and with neither it prints the command for the user to run. `--model`,
   else `LANES_MODEL`, picks the lane's model; pass one only when the user names it.
5. Report the result:
   - Exit 0: the lane's worktree, the claim (ticket, branch, port) and where the session opened.
     With `--terminal bg`, the id that `claude attach` takes. With no terminal, the command it
     printed, to run in a new terminal, and its note on how to have `start` open one next time.
   - Exit 3: refused, and nothing was opened. Another lane holds the ticket (`held`), its
     prerequisites have not landed or its plan marks it blocked (`not-ready`), a person must do part of it (`needs-human`: start
     it with `--human`), or this lane holds another ticket, which the message names. Suggest
     `/lanes:ready`, or another lane name. If the message says the lane already has a Claude Code
     session, pass on where it is, and leave it to the user to go back to it or close it.
   - Exit 4: the shared remote cannot be reached; nothing was claimed or opened.
   - Exit 1: report the message. If the terminal could not be opened, the claim is held: give the
     command it printed, to run by hand. If Claude Code is not signed in for that configuration
     folder, or origin/main pins a bmad-lanes too old for lanes, say what the message asks for
     (`/lanes:accounts` covers accounts).

If this session runs in a sandbox and `start` cannot reach the terminal (the Herdr window, tmux's
socket, or osascript), say so, and give the user the same command to run in a terminal of their own.

Start only the lane the user asked for, and never rerun `start` with other arguments on your own.
