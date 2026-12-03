# The Blazin Gauntlet

_Formerly Blaze-Dot. The `BLAZEDOT_*` settings, the log file and the autostart job keep the old name._

A pixel office for your Claude Code agents. Each session you have open is a
person on the floor, and where they stand tells you what they are doing. Click
anyone to read their output in the side panel.

## Requirements

There are no npm packages to install. You need:

| Requirement | Why |
| --- | --- |
| [Node.js](https://nodejs.org) 20 or later | Runs the server. Check with `node --version`. |
| [Claude Code](https://claude.com/claude-code) | The office shows its sessions. It reads the transcripts in `~/.claude/projects` and the session list in `~/.claude/sessions`, so it must run on the same computer as your sessions. |
| A current web browser | Chrome, Safari, Firefox or Edge, to view the office. |

Optional, for the extras:

| Optional | What it adds |
| --- | --- |
| macOS | Start at login (`npm run autostart:on`), the `/office` command, and **Open terminal** for sessions that are not in tmux. These use tools built into macOS (`launchctl`, `osascript`, `lsof`, `curl`, `open`). On Linux or Windows the office itself works; those extras don't. |
| [tmux](https://github.com/tmux/tmux) | **Open terminal** switches straight to the agent's tmux pane. |
| iTerm2 or Terminal | **Open terminal** brings the agent's window to the front. The first time, macOS asks whether Node may control it. |
| Google Chrome | `/office` opens the office in its own window. Without Chrome it opens in your default browser. |

## Run it

```sh
cd The-Blazin-Gauntlet
npm start          # or: npm run open, to open the browser too
```

Then open http://127.0.0.1:4600.

| Setting               | Default              | What it does                           |
| --------------------- | -------------------- | -------------------------------------- |
| `BLAZEDOT_PORT`       | `4600`               | The port on 127.0.0.1                  |
| `BLAZEDOT_HOURS`      | `3`                  | How far back to look for closed sessions (open ones always show) |
| `BLAZEDOT_CLAUDE_DIR` | `~/.claude/projects` | Where Claude Code keeps its transcripts |
| `BLAZEDOT_DORMANT_HOURS` | `12`             | An open session idle this long is dormant: listed in the HUD, not on the floor |

### Start it at login (macOS)

```sh
npm run autostart:on    # install and start a LaunchAgent
npm run autostart:off   # stop it and remove the LaunchAgent
```

`autostart:on` writes `~/Library/LaunchAgents/com.blazedot.office.plist` from
`scripts/launchd.plist.template`, filled in with the full path of `node`
(`command -v node`) and of this folder's `server.mjs`, and loads it with
`launchctl`. launchd starts The Blazin Gauntlet when you log in and restarts it if it
stops. Its output goes to `~/Library/Logs/Blaze-Dot.log`. Run it again after
you move this folder or change Node versions. `autostart:off` unloads the job
and deletes the plist; the log stays.

### Open it from Claude Code with `/office`

`extras/office.md` is a Claude Code slash command that starts The Blazin Gauntlet if it
isn't running and opens it in its own Chrome window (or your default browser).
To install it, copy it into your commands folder and point it at this folder:

```sh
mkdir -p ~/.claude/commands
sed "s#/path/to/Blaze-Dot#$PWD#" extras/office.md > ~/.claude/commands/office.md
```

Run that from this folder, then type `/office` in any Claude Code session. It
runs `scripts/office-open.sh`, which never starts a second copy and logs to
`~/Library/Logs/Blaze-Dot.log`.

### Tests

```sh
npm test           # node --test tests/, no dependencies
```

The tests start their own copy of the server on a free port in 4700–4799, with
temporary fixture folders for transcripts and the session registry, so they
never touch `~/.claude` or an instance of The Blazin Gauntlet already running on 4600.

For poking at the animation, open http://127.0.0.1:4600/?debug=1: the page then
exposes its characters and agents as `window.__blazedot` in the browser console.
It reads nothing extra and changes nothing else.

## Reading the floor

| Where they are          | What it means                                     |
| ----------------------- | ------------------------------------------------- |
| Their own desk          | Editing or writing files, or thinking             |
| Library                 | Reading files, searching code, loading a skill    |
| Server room             | Running a shell command                           |
| Lobby kiosks and booths | Browsing the web, or using an MCP tool like Slack |
| Whiteboard              | Planning, updating the task list                  |
| Meeting table           | A lead and the helpers it started (see below)     |
| Reception, facing you   | Needs you: a question, plan approval, or a permission prompt ("Waiting for your approval") |
| Kitchen                 | Done with a turn and waiting for you              |
| Couch, asleep           | Idle for 20 minutes or more                       |
| Next to another agent   | Messaging that session (speech bubble)            |
| Dancing, beamed up or chased off the sidewalk | The session ended, so they are going home |
| Not on the floor        | Dormant: open but idle 12 hours or more. Its HUD row is dimmed and still opens its panel |

A permission prompt comes from Claude Code's own registry (`~/.claude/sessions`):
while a prompt blocks the turn, it marks the session as waiting. A long command
that is still running is never shown as needing you. Idle time counts only
prompts, replies, tool calls and tool results. The housekeeping records Claude
Code appends to quiet transcripts do not wake anyone up.

When one session messages another, the one that started the exchange walks
over to the other and stands with them while they talk. A visit ends a minute
after the last message. New sessions arrive along the sidewalk, one at a time, and come in
through the front door (when you open or reload the page, everyone already there
just appears at their spot). When you exit a session, it walks back out to the sidewalk and leaves in a way picked at
random: most often a little dance (moonwalk, cheer, spin, disco, robot, pogo or shimmy), sometimes a flying
saucer that zaps it, wraps it in a force field and beams it up, and now and then a sasquatch.
The sasquatch charges in from behind: usually the agent outruns it and they both race off the
edge of the screen, but sometimes it catches them, throws them over its shoulder and strolls
off. The odds are the `EXITS` weights in `public/app.js`. Open the page with `?debug=1` and run
`__blazedot.exit('ufo')` (or `'carry'`, `'chase'`, `'dance'`) to watch a stand-in leave that way. With
reduced motion turned on, they just fade out.

About one agent in ten turns up dressed as each of three adventurers: a knight
(plumed helmet, shield and sword), a ranger (hood, cloak and quiver) or a wizard
(pointed hat, starry robe and a staff with a glowing tip). The costume comes from
the agent's ID, so an agent keeps it for the whole session.

Helper agents (subagents) walk in from the street and sit under their lead in
the HUD. While a lead has helpers working, it holds a meeting: the lead sits at
the head of the meeting table, and its helpers take the chairs nearest it. Each
helper's bubble shows what it is doing. Helpers the lead waits on wear a mint
badge. Background helpers wear a sky-blue badge and headband, and the HUD calls
them "background helper". A lead's side panel lists its helpers: click one to
read its output. Helpers leave when they finish. The windows
and the lights follow the time of day on your computer.

Out front, traffic drives both ways along the street, with headlights after dark.
Every minute or so a frog tries to hop across. Most make it to the lawn; some
do not. Open the page with `?debug=1` and run `__blazedot.street.spawnFrog()` in
the console to send one now. With reduced motion turned on, the cars stay parked
and no frogs come.

## Security

The Blazin Gauntlet sees everything your agents see, so it is built to stay on your computer.

- **Local only.** It listens on `127.0.0.1`, never on a network interface.
- **Nothing goes out.** The server has no outbound network code. The page's
  Content Security Policy allows connections only back to its own server,
  and it loads no fonts, scripts or images from anywhere else.
- **Other websites can't read it.** It answers only to the `127.0.0.1` and
  `localhost` host names, which blocks DNS rebinding. It sends no CORS headers
  and refuses cross-origin and cross-site requests.
- **Read-only, with one exception.** It only reads the transcripts. Agent IDs
  are checked and looked up in memory, never used to build a file path.
- **Open terminal.** The one action it takes. It finds the agent's tmux pane in
  Claude Code's own registry (`~/.claude/sessions/*.json`), switches tmux to it
  and brings iTerm2 or Terminal to the front. Outside tmux it looks up the
  session process's tty with `ps` and selects the iTerm2 or Terminal tab on it.
  It never launches a terminal app that is not already running. It runs fixed commands without a
  shell, with checked values that never come from the page. Only The Blazin Gauntlet's
  own page can call it: the request must carry its origin and a custom header.
  The first time, macOS asks whether Node may control iTerm2.
- **Secrets are masked.** API keys, tokens, passwords, private keys and JWTs
  are replaced with `[redacted]` before anything reaches the page. This is a
  best effort, not a guarantee.
- **No dependencies.** Plain Node and plain browser code, nothing from npm.

## Answering an agent

Click a person (or their HUD row) to open their output, then use **Open terminal**
(**Answer in terminal** when they are waiting on you) at the top of the panel.
It jumps tmux to that agent's pane. A helper opens its caller's pane. A session
running outside tmux gets its iTerm2 or Terminal tab brought forward instead,
and the message says if that tab could not be found (other terminal apps, such
as an editor's built-in terminal, cannot be raised). The panel
and the HUD also show each agent's Claude Code session name.
