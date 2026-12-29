# weeklog

A weekly rundown of what you built, taken from your local git repos and GitHub, and a first draft of a blog post about it.

It runs from the terminal today. An [Omarchy](https://omarchy.org) bar icon and panel, and a weekly schedule, are planned.

## Use

Needs Node 24 or later, git 2.37 or later, [`gh`](https://cli.github.com) signed in, and [Claude Code](https://claude.com/claude-code) signed in.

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
| `show` | print the newest rundown again |
| `draft --no-answers` | skip the questions. The draft marks what it could not know as `[Fill in: ...]` |
| `repo <name> --article off` | keep a repo out of articles |
| `repo <name> --article on` | allow all its work in articles, even if private or not pushed |
| `repo <name> --article default` | back to the usual rule: only work pushed to a public repo |
| `repo <name> --diffs on` | also send code from a repo that is not public |
| `repo <name> --ignore on` | leave a repo out completely |

Everything is saved in `~/.local/share/weeklog/`, readable only by you. Drafting again makes a new file and never changes an earlier one. Nothing is ever published.

Settings are in `config.json` there. For example:

```json
{ "roots": ["~/Work"], "week": { "day": 5, "hour": 16 }, "models": { "rundown": "sonnet", "article": "opus" } }
```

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

## Test

```
npm test
```

The tests use throwaway repos and stand-ins for `gh` and `claude`, and need no network.
