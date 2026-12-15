# Brief: build "Team Pulse"

## Goal
A small web app that 4 teammates (David, Andrei, Nick, Daniel) open in their browsers during a 3-day hackathon. They sit in one room at TU Wien, each on their own laptop, all working on one GitHub repo (https://github.com/andreisticlaru/microscopy-hackathon-3). The page shows, live:

1. **Team git activity**: who is on which branch, who committed, pulled, pushed, checked out, and which files each person is changing right now (uncommitted too). Click any event or file to see the diff, with red and green lines.
2. **AI teamwork**: how David's AIs work together. Claude Code is the lead. It calls Astra (GPT through Codex) and Gemini through MCP tools, runs `codex exec` builds, and launches subagents. Show this as a live flow: nodes for David, Claude, Astra, Gemini and Subagents, an edge that pulses when a message goes between two of them, and a log of each message (who to whom, a short preview, and the full text when clicked). Other teammates who use Claude Code can plug in the same way, so the AI events are tagged with the person's name.

## Context
- Windows 11 and probably macOS laptops. Node 24 is installed. Git is installed.
- One laptop (David's) runs the hub. The others reach it over the room's Wi-Fi at `http://<david-ip>:4321`. University Wi-Fi may block traffic between laptops. Note this in the README and make the hub URL a setting, so a tunnel URL can be used instead later.
- **Detect git events from the reflog.** That is more exact than polling `git status`. `.git/logs/HEAD` has lines for `commit:`, `pull:`, `checkout:`, `merge`, `rebase`, `reset`. `.git/logs/refs/remotes/origin/<branch>` gets `update by push` lines on push. Also poll `git status --porcelain=v1 -b` and `git diff` every ~3 s for live changes, and send only when something changed.
- **Claude Code hooks** send JSON on stdin. Fields include `hook_event_name` (`UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `SubagentStop`, `Stop`), `session_id`, `cwd`, `prompt` (for UserPromptSubmit), `tool_name`, `tool_input` and `tool_response`. Map them to flow events like this:
  - `UserPromptSubmit` gives David → Claude.
  - Tool `mcp__astra__ask_astra` gives Claude → Astra on Pre, and Astra → Claude on Post.
  - Tool `mcp__gemini-cli__ask-gemini` (and any `mcp__gemini-cli__*`) does the same for Gemini.
  - Tool `Agent` gives Claude → Subagent, and the reverse on Post.
  - Tool `Bash` whose command contains `codex exec` gives Claude → Astra (build), and the reverse on Post.
  - `Stop` gives Claude → David (turn done).
  - Ignore other tools, or count them as small "Claude working" ticks.
- **The hook must never slow or break Claude Code.** Use a 1.5 s network timeout, swallow every error, always exit 0 and print nothing.

## Output
Files in this folder:
- `server.js`: the hub. Use only Node built-ins (http, fs, path, crypto), no npm packages. It serves `public/`. `POST /git` and `POST /ai` take reports. `GET /events` is Server-Sent Events for live updates. `GET /state` is a JSON snapshot. Keep the last ~500 events in memory and append them to `data/events.jsonl` so a restart keeps the history. Port comes from env `PORT`, default 4321. Bind `0.0.0.0` and print the LAN URLs at startup.
- `agent.js`: each teammate runs `node agent.js --hub http://IP:4321 --name Andrei --repo C:\path\to\repo`. It sends git events and live working-tree status with diffs.
- `ai-hook.js`: the Claude Code hook. It reads the hub URL and name from env `PULSE_HUB` and `PULSE_NAME`, or from a `pulse.json` next to it.
- `public/index.html`: one page, with CSS and JS inline. Three areas: people cards (name, online dot, branch, ahead/behind, changed-file count), a live timeline, and the AI flow diagram with its log. A diff viewer opens in a side sheet. It reconnects to SSE by itself.
- `test.js`: `node test.js` starts the server on a random port, posts a fake git event and a fake AI event, checks `/state` holds both, checks that a report without the key is rejected, then exits 0 or 1.
- `README.md`: short setup for the hub, a teammate, and the hook. Include the exact `.claude/settings.json` hook block for `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `SubagentStop` and `Stop` running `node <abs path>/ai-hook.js`.
- `.gitignore`: `data/`, `.env`, `pulse.json`.
- `report.md`: what you built, how you tested it, what you could not test.

Design: follow Apple's Human Interface Guidelines. Use the system font stack (-apple-system, "SF Pro", "Segoe UI Variable", sans-serif), light and dark mode through `prefers-color-scheme`, calm neutral surfaces, one accent color, 8 pt spacing, rounded cards with soft shadows, and a small fixed color per person and per AI. Monospace for diffs. Respect `prefers-reduced-motion`. It must work at 1280 px wide and on a phone.

## Boundaries
- **Security.** Every POST needs header `x-pulse-key` matching env `PULSE_KEY`, or the server refuses it. The README tells the team to pick one shared key. Escape every string you render, because diffs and prompts are untrusted. Never send `.env` files, files matching `*.key`, `*.pem` or `*secret*`, or untracked file contents (send untracked file names only). Cap one diff at 200 KB and one AI message preview at 20 KB.
- No npm dependencies, no build step, no external CDNs (the room's Wi-Fi may be poor).
- Write only inside this folder. Do not touch other folders. Do not run `git commit` or `git push`.
- Keep it small. Aim for about 1,000 lines in total and skip extra features. Run `node test.js` and make it pass before you finish.
