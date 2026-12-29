# Weeklog

A weekly rundown of what you built, taken from your local git repos and GitHub, and a first draft of a blog post about it. An icon in the [Omarchy](https://omarchy.org) bar lights up when there is something to read.

![The Weeklog panel, with an example week](preview.png)

## Install

```
omarchy plugin add https://github.com/J3ffJessie/weeklog.git --enable
```

It needs, all of them signed in or installed already:

- Node 24 or later (Omarchy's `nodejs` package works) and git 2.37 or later
- [`gh`](https://cli.github.com), signed in to GitHub
- [Claude Code](https://claude.com/claude-code), signed in. Each rundown and each article uses your Claude plan or credit

Weeklog looks for repos in `~/Work`. For other folders, write this to `~/.local/share/weeklog/config.json`:

```json
{ "roots": ["~/Projects", "~/src"] }
```

## Remove

Switch the weekly rundown off in Setup first, if it is on. Then:

```
omarchy plugin remove io.github.j3ffjessie.weeklog
```

If you forget the switch, the timer stays but does nothing. `rm ~/.config/systemd/user/weeklog.{timer,service}` clears it away. Your rundowns and drafts are kept in `~/.local/share/weeklog/`.

## Use

Click the newspaper, then **Collect the last 7 days**. When the icon lights up, read the rundown, answer the questions you like, and press **Write article**. The draft opens in your editor, with `[Fill in: ...]` wherever only you know the answer. Nothing is ever published.

| Icon | |
|---|---|
| Outlined newspaper | nothing new. Faded: nothing collected yet |
| Clock | collecting or writing |
| Filled newspaper, in the accent colour | a new rundown or draft |
| Exclamation mark | something failed. The panel says what, and can try again |

Everything works by keyboard: Tab moves, Enter presses, the arrows scroll and Esc closes. What you type is kept when the panel closes. Work goes on if you close the panel or the shell restarts.

### Every week

**Setup** has a switch that writes a rundown every Friday at 16:00 and sends a notification. It is off until you turn it on. A run missed while the computer was off happens after the next start. If GitHub cannot be reached, it tries again for half an hour and then goes on with local work. Articles are only written when you ask.

For another time, add for example `"week": { "day": 0, "hour": 18 }` to `config.json` (0 is Sunday), then switch it off and on.

### A key

To open the panel with a key, add this to `~/.config/hypr/bindings.lua` with a key of your choice:

```lua
o.bind("SUPER + ALT + J", "Weeklog", "omarchy-shell shell toggle io.github.j3ffjessie.weeklog")
```

## In the terminal

The same command is in the plugin's folder, `~/.config/omarchy/plugins/io.github.j3ffjessie.weeklog`, or in a clone of this repository.

```
./bin/weeklog repos              # which repos were found, and what may feed an article
./bin/weeklog run --days 7       # the rundown for the last 7 days
./bin/weeklog draft              # answer 2-3 questions, then get an article
```

| Command | |
|---|---|
| `run` | this week so far. A week runs from Friday 16:00 to the next |
| `run --last` | the last finished week |
| `run --week 2026-12-24` | the week that holds this date |
| `run --dry-run` | print exactly what would be sent, without sending it |
| `schedule on\|off\|status` | the weekly rundown |
| `show` | print the newest rundown again |
| `draft --no-answers` | skip the questions. The draft marks what it could not know as `[Fill in: ...]` |
| `repo <name> --article off` | keep a repo out of articles |
| `repo <name> --article on` | allow all its work in articles, even if private or not pushed |
| `repo <name> --article default` | back to the usual rule: only work pushed to a public repo |
| `repo <name> --diffs on` | also send code from a repo that is not public |
| `repo <name> --ignore on` | leave a repo out completely |

Everything is saved in `~/.local/share/weeklog/`, readable only by you. Drafting again makes a new file and never changes an earlier one. Nothing is ever published.

Other settings for `config.json` there:

```json
{ "depth": 3, "emails": ["old@address"], "models": { "rundown": "sonnet", "article": "opus" }, "budget": { "rundown": 1, "article": 3 } }
```

`depth` is how many folders deep to look for repos, `emails` adds addresses you have committed with, and `budget` is the most one request may cost, in dollars.

## What is sent to Claude

| | Private rundown | Questions and article |
|---|---|---|
| Work pushed to a public GitHub repo | messages, pull request and issue text, file names, extracts of the changes | the same |
| Everything else: private repos, repos without GitHub, commits you have not pushed | messages, pull request and issue text, file names | nothing, unless you switch the repo on |

- A repo counts as public only when GitHub says so during that run.
- The article is written from permitted commits, never from the rundown, which can mention private work.
- Your answers to the questions do go into the article.
- Files such as `.env` and keys are skipped, and likely secrets and email addresses are blanked out first. That catches common cases, not every case.
- Claude is started without tools, so text in a commit cannot make it do anything but write.

Your repos are only read. weeklog never fetches, so it sees a remote as of your last fetch or push.

## What it does on your computer

- **Network:** only through `gh`, to read your GitHub activity, and `claude`. There is no telemetry.
- **Programs it runs:** `git`, `gh`, `claude`, `systemd-run` and `systemctl --user` for background work, `wl-copy`, `omarchy-launch-editor` and `omarchy-notification-send`. Commit messages and code reach them on standard input, never on a command line.
- **Files it writes:** `~/.local/share/weeklog/`, and two systemd user units while the weekly rundown is on. It never uses sudo and never writes to your repos.

## Develop

```
npm test
./dev-install.sh             # install this working copy as a second plugin, "Weeklog (dev)"
./dev-install.sh --remove
```

Both copies share the same rundowns and settings, and the weekly rundown runs from the copy it was last switched on in.

The tests use throwaway repos and stand-ins for `gh`, `claude` and `systemd-run`, and need no network.
