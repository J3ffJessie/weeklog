# Weeklog

A weekly rundown of what you built, taken from your local git repos and GitHub, and a first draft of a blog post about it. An icon in the [Omarchy](https://omarchy.org) bar lights up when there is something to read.

- **Your choice of AI:** Claude Code, Codex, Ollama on your own computer, OpenAI, Google Gemini, OpenRouter or a similar service. Or none, for a plain list.
- **Your style:** give it a few posts you wrote, and drafts follow how you write.
- **Every week, if you like:** the rundown, and the article too, ready on Friday afternoon.
- **Private by default:** nothing is sent until you choose an AI, and private work stays home until you allow it.

![The Weeklog panel, with an example week](preview.png)

## Install

```
omarchy plugin add https://github.com/J3ffJessie/weeklog.git --enable
```

It needs:

- Node 24 or later (Omarchy's `nodejs` package works) and git 2.37 or later
- [`gh`](https://cli.github.com), signed in to GitHub
- An AI to write with, signed in or with an API key. See [Choosing an AI](#choosing-an-ai). Without one you still get the plain list
- `secret-tool` from `libsecret`, only for API keys

Weeklog looks for repos in `~/Work`. For other folders, add `roots` to `~/.local/share/weeklog/config.json`. Create the file if it is not there, and keep what is in it if it is:

```json
{ "roots": ["~/Projects", "~/src"] }
```

## Update

```
omarchy plugin update io.github.j3ffjessie.weeklog
omarchy restart shell
```

Without the restart, the bar goes on showing the old version. Your settings, rundowns and drafts are kept.

## Remove

Switch the weekly rundown off in Setup first, if it is on. Then:

```
omarchy plugin remove io.github.j3ffjessie.weeklog
```

If you forget the switch, the timer stays but does nothing. `rm ~/.config/systemd/user/weeklog.{timer,service}` clears it away. Your rundowns, drafts and writing samples are kept in `~/.local/share/weeklog/`. API keys stay in the system keyring unless you press **Remove the key** in Setup first.

## Use

Click the newspaper, choose an AI in **Setup** at the top right, go **Back**, then press **Collect the last 7 days**. When the icon lights up, read the rundown, answer the questions you like, and press **Write article**. The panel then shows the draft, to open in your editor or copy. It says `[Fill in: ...]` wherever only you know the answer. Nothing is ever published.

| Icon | |
|---|---|
| Outlined newspaper | nothing new. Faded: nothing collected yet |
| Clock | collecting or writing |
| Filled newspaper, in the accent colour | a new rundown or draft |
| Exclamation mark | something failed. The panel says what, and can try again |

Everything works by keyboard: Tab moves, Enter presses, the arrows scroll and Esc closes. What you type is kept when the panel closes. Work goes on if you close the panel or the shell restarts.

![Setup, where you choose the AI, the writing style and the weekly schedule](docs/settings.png)

### Your writing style

Drafts can follow how you write:

1. Press **Open the folder** in **Setup**. It is `~/.local/share/weeklog/samples/`.
2. Put in about three posts you wrote, of the kind you want to write. Plain text only: `.md`, `.txt` or no ending, and 50 words or more.
3. Open **Setup** again to see which files are used, and which are not.

Every article after that uses them. Weeklog reads the five newest files, and only the first part of very long ones. Take them out again to go back to the usual voice.

The AI is told to take the style and nothing else. Links from samples are removed from the draft, and if eight or more words in a row match a sample, Weeklog tells you to check them.

### Every week

**Setup** has a switch that writes a rundown every Friday at 16:00 and sends a notification. It is off until you turn it on. A run missed while the computer was off happens after the next start. If GitHub cannot be reached, it tries again for half an hour and then goes on with local work.

With that on, a second switch writes the article too, in your writing style if you added samples. Nobody has answered the questions at that point, so expect more `[Fill in: ...]` gaps. Answer the questions and press **Write another draft** for a fuller one. Without this switch, articles are only written when you ask.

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
| `schedule article on\|off` | whether the weekly run writes the article too |
| `ai` | which AI writes, and what it may see |
| `samples` | your writing samples, and their folder |
| `show` | print the newest rundown again |
| `draft --no-answers` | skip the questions. The draft marks what it could not know as `[Fill in: ...]` |
| `repo <name> --article off` | keep a repo out of articles |
| `repo <name> --article on` | allow all its work in articles, even if private or not pushed. The AI must be allowed private work too |
| `repo <name> --article default` | back to the usual rule: only work pushed to a public repo |
| `repo <name> --diffs on` | also send code from a repo that is not public |
| `repo <name> --ignore on` | leave a repo out completely |

Everything is saved in `~/.local/share/weeklog/`, readable only by you. Drafting again makes a new file and never changes an earlier one. Nothing is ever published.

Other settings for `config.json` there:

```json
{ "depth": 3, "emails": ["old@address"], "models": { "rundown": "sonnet", "article": "opus" }, "budget": { "rundown": 1, "article": 3 } }
```

`depth` is how many folders deep to look for repos, `emails` adds addresses you have committed with, and `budget` is the most one request may cost, in dollars.

## Choosing an AI

Until you choose one in **Setup**, nothing is sent to any AI and Weeklog shows plain lists of your work.

**1. Pick an AI** at the top of **Setup**:

![The list of AIs in Setup: none, Claude Code, Codex, Ollama, OpenAI, Google Gemini, OpenRouter or another service](docs/choose-ai.png)

**2. Set it up.** What you see depends on the AI. A service that needs an API key asks for it, then lets you choose the models. **Test the connection** sends one test sentence and none of your work.

![Setup with OpenAI chosen: the API key, a model for the rundown and one for articles, and the switch for private work](docs/ai-key.png)

| | Needs | Good to know |
|---|---|---|
| Claude Code | [Claude Code](https://claude.com/claude-code), signed in | uses your Claude plan or credit |
| Codex | [Codex](https://developers.openai.com/codex), signed in with `codex login` | uses your ChatGPT plan or credit. Whether OpenAI may learn from your work depends on your plan and settings. See [Codex and its tools](#codex-and-its-tools) |
| Ollama | [Ollama](https://ollama.com) with a model | runs on this computer. Small models write weaker drafts |
| OpenAI | an API key | asked not to store the request |
| Google Gemini | an API key | Google may use what its free tier receives to improve its products |
| OpenRouter | an API key | only companies that keep nothing and do not train on it |
| Another service | an address, and often a key | anything with an OpenAI-style API and JSON schema replies, such as LM Studio or llama.cpp on this computer |

Requests to paid APIs are billed by the service. Weeklog's `budget` setting covers Claude Code only, so set a spending limit there.

In the terminal:

```
./bin/weeklog ai use openai      # or claude, codex, ollama, gemini, openrouter, custom, none
./bin/weeklog ai key             # asks for the key without showing it
./bin/weeklog ai models
./bin/weeklog ai set --model <name>
./bin/weeklog ai check           # sends one test sentence, none of your work
```

### Codex and its tools

Codex is a coding agent, and it always tells its models about a code runner or file edits. Text hidden in a commit could try to use them, so Weeklog:

- switches off every feature your version of Codex lists,
- lets commands and edits read only the system's programs and an empty folder, write nothing and reach no network, and
- stops without sending anything if Codex does not accept these settings.

In a test with Codex 0.180, every attempt to run code, read a file elsewhere or write one was refused. This rests on Codex's own switches and sandbox, though, where the other choices are given no such tools at all. Codex also adds your own `AGENTS.md` from its folder, if you have one.

## What is sent to the AI

| | Private rundown | Questions and article |
|---|---|---|
| Work pushed to a public GitHub repo | messages, pull request and issue text, file names, extracts of the changes | the same |
| Everything else: private repos, repos without GitHub, commits you have not pushed | nothing, unless you allow private work for that AI. Then messages, pull request and issue text, file names | nothing, unless you allow it for that AI and also switch the repo on |

- Work goes to the AI you chose and no other. If it fails, you are told; nothing is tried elsewhere.
- **Send private work too** is off for each AI until you turn it on for that one. Changing the address of a service turns it off again. Ollama gets private work without asking, because it stays on this computer: models that run on Ollama's servers are refused.
- `repo <name> --diffs on` adds code from that repo to what an allowed AI gets.
- No tools are offered to any AI, except that Codex names its own, [switched off and fenced in](#codex-and-its-tools).
- API keys are kept in the system keyring, tied to one address. They are never written to a file or put on a command line.
- Addresses must use https, unless they are on this computer. Redirects are not followed.
- A commit counts as public only when GitHub says, during that run, that the repo is public and that one of its branches holds the commit. What your clone remembers of a remote is not trusted, since the remote's address may have changed. If GitHub cannot confirm it, the commit is treated as private.
- The article is written from permitted commits, never from the rundown, which can mention private work.
- With the weekly switches on, the rundown and the article are sent without asking you each time, by the same rules.
- Your answers to the questions do go into the article.
- Writing samples, if you add any, are sent only when an article is written, whether or not they were ever published. Code and links are left out of them, and likely secrets and email addresses are blanked out.
- Files such as `.env` and keys are skipped, and likely secrets and email addresses are blanked out first. That catches common cases, not every case.
- What a service does with work it receives is up to its own terms. For certainty, use Ollama. Ollama itself contacts ollama.com when it starts, without your work; `OLLAMA_NO_CLOUD=1` in its environment stops that.

Your repos are only read. Weeklog never fetches, so it sees a remote as of your last fetch or push.

## What it does on your computer

- **Network:** `gh`, to read your GitHub activity, and the AI you chose. There is no telemetry.
- **Programs it runs:** `git`, `gh`, `claude` or `codex` if you chose it, `secret-tool` for API keys, `systemd-run` and `systemctl --user` for background work, `wl-copy`, `xdg-open` for the samples folder, `omarchy-launch-editor` and `omarchy-notification-send`. Commit messages and code reach them on standard input, never on a command line.
- **Files it writes:** `~/.local/share/weeklog/`, and two systemd user units while the weekly rundown is on. It never asks for administrator rights and never writes to your repos.

## Develop

```
npm test
./dev-install.sh             # install this working copy as a second plugin, "Weeklog (dev)"
./dev-install.sh --remove
```

Both copies share the same rundowns and settings, and the weekly rundown runs from the copy it was last switched on in.

The tests use throwaway repos and stand-ins for `gh`, the AI services, the keyring and `systemd-run`, and need no network.

## License

[MIT](LICENSE). The programs Weeklog uses are listed under [Install](#install) and [What it does on your computer](#what-it-does-on-your-computer). None of them are included here, and each has its own license.
