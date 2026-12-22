# ADR 0009: a lane in Herdr opens in the space `start` ran in, or one the person picks

- Status: accepted (2026-12-21), by the merge of its pull request
- Amends: ADR 0007, "The terminal" (the `herdr` row: "in the space the Herdr window shows")
- Evidence: the owner's report, 2026-12-21, that lanes open in the wrong space; `herdr-app` 0.1.21,
  its `commands` list and its guide (`herdr-app --skill`), read the same day

## Context

ADR 0007 opens a lane's tab with `herdr-app do tab.new` and names no space. Herdr's list of commands
gives the default: "Make a tab in a space (default: the selected one)". The selected space is the one
the window shows when the call arrives. `start` calls it last, after a fetch, the account checks and
the claim, which take seconds. A person who looks at another space meanwhile gets the lane there.

What Herdr offers:

- a terminal's address is in its environment, as `HC_TERMINAL_ID`;
- `herdr-app ls` prints spaces, their tabs and the terminals in them, with those addresses, and
  changes nothing in the window;
- `tab.new` takes `space`, an id from that list;
- a space can live on another machine, and its tabs then run there.

## Decision

- The lane opens in the space that holds the terminal `start` ran in. When none does, as when `start`
  runs outside Herdr, it opens in the space the window shows, as before.
- `--space <name>` chooses another, by its name or its id. A name that matches no space, or more than
  one, stops `start` with an error.
- When a person runs `start` at a terminal and this machine has more than one space, `start` lists
  them and asks. Enter takes the space above; a number takes another. With `--space`, `--json` or
  `--dry-run`, or when standard input or output is not a terminal, it asks nothing.
- `start` prints the space, and the others when it did not ask, and `--json` reports it as `space`.
- `/lanes:start` runs a dry run first and asks the person in the session.
- Spaces on another machine are neither listed nor accepted: the lane's worktree is on this one.

All of it comes before the worktree is made and the ticket claimed, so a person who stops at the
question leaves nothing behind, and no claim runs out while they choose.

When `herdr-app ls` does not answer, `start` goes on and names no space, as before, unless `--space`
was given.

## Consequences

- `start` at a terminal in Herdr with several spaces now waits for a key. A script that gives it a
  terminal must pass `--space`.
- bmad-lanes reads one more output it does not own. If the shape of `ls` changes, the lane goes back
  to the space the window shows, and `--space` and the question stop working.

## Alternatives considered

| Alternative | Outcome |
|---|---|
| a new space for each lane (`space.new`) | rejected: with 2 to 4 lanes running, the list of spaces fills with lanes, away from their project |
| the space whose folder is the project's | rejected: a space's folder is only where its terminals start, and two spaces can share one |
| ask only when the terminal's own space cannot be found | rejected: the owner asked to check the space each time and be able to change it |
| an environment variable for a default space | not now: the space differs by project, and nobody has asked for it |
