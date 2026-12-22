# ADR 0011: `start` opens one session in a lane

- Status: proposed (2026-12-22)
- Amends: ADR 0007, "`bmad-lanes start`" (step 3: running `start` again reopens the session)
- Evidence: #153, from the field test of 2026-12-22 (UTC); Claude Code's documentation, and probes with
  Claude Code 2.1.354 on macOS, both the same day

## Context

Claiming a ticket the lane already holds renews the claim, so running `start` again reopens a lane
whose terminal was closed. ADR 0007 wants that. `start` does not ask whether the first session is
still open. In the field test `/lanes:start guards 2` ran twice, and two sessions, opened 76 seconds
apart, built one ticket in one worktree. They share the claim, so `lanes` cannot tell them apart: neither is
refused by `heartbeat`, and either could land. The second stopped only because it saw a file change
under it.

`start` opens sessions in six ways (Herdr, tmux, iTerm, Terminal, `claude --bg`, or a command the
person runs), so asking the terminal would take a different answer for each.

Claude Code has one answer for all of them. `claude agents --json` prints every live session, with its
folder, and background sessions that are still working or blocked. Its documentation calls this "the
supported way to read session state from outside Claude Code" [agent-view, "Read session state from a
script"]. Measured:

- A session opened in a tmux window was listed 0.4 seconds later, and so were a second one in the same
  folder and a headless `claude -p`.
- One killed with `kill -9`, and one whose terminal was closed, left the list within 0.1 seconds.
- One call took 0.07 seconds, and needed no terminal.
- The list is per configuration folder: under another `CLAUDE_CONFIG_DIR` it showed none of these.

## Decision

**`start` refuses a lane that has a live session.** It runs `claude agents --json` under the
configuration folder the lane will use, and looks for a session whose folder is the lane's worktree,
or is inside it. If there is one, it opens nothing, claims and renews nothing, and exits 3, as when
the lane holds another ticket. `--loop` and `--human` are checked too, and `--dry-run` reports the
same refusal.

**Any session counts,** idle or busy, whoever opened it and whichever ticket it was for. Two sessions
in one worktree is what goes wrong, whatever each was opened to do.

**The message says how to go on:** return to that session, or close it and run `start` again. It gives
the session's process id, when it started and whether it is busy, and for a background session the
`claude attach` command. It gives the session's name only when that is a name `start` gives, since
Claude can name a session after what it has read, and `/lanes:start` puts the message in front of
Claude.

**When the list cannot be read,** as with a Claude Code too old to have it, `start` goes on as before
and says in a note that it could not check.

There is no option to open a second session anyway. A person who wants one can run `claude` in the
worktree.

It is a patch release: it corrects wrong behaviour, and `start` gains no option or output field.

## Consequences

- A lane whose terminal was closed reopens as before, since its session is gone from the list.
- A lane that landed its ticket and still has its old tab open must have that tab closed before
  `start` gives it another ticket. Until now `start` opened a second tab beside it.
- Two `start`s on one lane within a few seconds of each other can still both pass, since neither
  session is listed yet.
- A session under another Claude account's folder is not seen.
- `start` relies on one more Claude Code command. The suite's stub pins its output, so a change
  upstream shows in a field test.
- Not measured: Linux, and iTerm and Terminal windows. The list does not depend on the terminal.

## Alternatives considered

| Alternative | Outcome |
|---|---|
| ask each terminal: `herdr-app ls`, `tmux list-panes`, AppleScript | rejected: four answers to keep right, and none for a command the person ran |
| a file with the session's process id, written as it opens | rejected: it has to outlive crashes and reused ids, which Claude Code's own list already handles |
| take a recently renewed claim to mean a live session | rejected: it would lock a person out of a lane for up to 30 minutes after its terminal closed |
| a warning in the plugin's session-start hook | rejected as the fix: the plugin is optional, and by then the second session is open |
| ask "open a second session?" at a terminal | rejected: `/lanes:start` and scripts have none, and nobody has needed a yes |
| refuse only a busy session | rejected: a session waiting for an answer is idle, and still in the middle of its ticket |
