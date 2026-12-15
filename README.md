# Team Pulse

Use Node 24 and Git. Run commands from a copy of this folder on each laptop. No install or build step is needed. Keep this folder outside the monitored checkout.

## David’s hub

Pick one long random shared key and give it to the four teammates privately. To generate one, run `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. Set the same value in every terminal running a hub, agent or Claude Code.

```powershell
$env:PULSE_KEY = 'replace-with-shared-key'
node server.js
```

On macOS use `export PULSE_KEY='replace-with-shared-key'` instead of the PowerShell assignment. Optionally set `PORT` before starting. Open `http://localhost:4321` on David’s laptop and share the printed Wi-Fi URL with the others.

**Viewing needs the key too.** Open the page once as `http://<hub>:4321/?k=<shared key>`. That sets a cookie, so later visits work without it. Plain HTTP carries the key, diffs and AI text in cleartext. Use a trusted private network. TU Wien Wi-Fi may isolate laptops. If so, use a private hotspot or an access-controlled tunnel that supports SSE, and replace the URL in browsers, `--hub` and `PULSE_HUB`. Avoid public tunnels.

## Git on each laptop

Set the key as above. Use your own name (David, Andrei, Nick or Daniel), the hub URL and the path to your local microscopy-hackathon-3 checkout.

```sh
node agent.js --hub http://192.168.1.23:4321 --name Andrei --repo "C:/work/microscopy-hackathon-3"
```

On macOS the path might be `"$HOME/work/microscopy-hackathon-3"`. Leave the agent running. Click a person to inspect files, a Git event to see its revision diff, or an AI message to read its text. ↑ and ↓ show commits ahead of and behind the local upstream reference. Select an owner in AI flow to switch sessions by teammate.

The agent reads new HEAD and origin reflog entries from startup onward. No-op pulls and pushes without an entry are invisible. It polls every three seconds, sends changes plus a small heartbeat every 12 seconds, and appears offline after 30 seconds. Staged and unstaged patches appear in that order. Untracked files show names only. The agent skips .env variants, *.key, *.pem, names containing “secret” and pulse.json. Renames appear as deletion and addition.

## Claude Code on each participating laptop

Set `PULSE_HUB`, `PULSE_NAME` and `PULSE_KEY` in Claude’s environment, or create an ignored `pulse.json` beside ai-hook.js. Environment variables take precedence.

```json
{"PULSE_HUB":"http://192.168.1.23:4321","PULSE_NAME":"David","PULSE_KEY":"replace-with-shared-key"}
```

Merge the following into the hackathon repo’s local copy of `.claude/settings.json`. Replace all five paths for your laptop. Use forward slashes and keep the escaped quotes around paths with spaces. Keep machine-specific paths out of shared commits. Restart Claude Code and submit a prompt.

```json
{
  "hooks": {
    "UserPromptSubmit": [{"hooks": [{
      "type": "command",
      "command": "node \"C:/Users/David/Desktop/Microscopy AI - David/team-pulse/ai-hook.js\"",
      "async": true
    }]}],
    "PreToolUse": [{"hooks": [{
      "type": "command",
      "command": "node \"C:/Users/David/Desktop/Microscopy AI - David/team-pulse/ai-hook.js\"",
      "async": true
    }]}],
    "PostToolUse": [{"hooks": [{
      "type": "command",
      "command": "node \"C:/Users/David/Desktop/Microscopy AI - David/team-pulse/ai-hook.js\"",
      "async": true
    }]}],
    "SubagentStop": [{"hooks": [{
      "type": "command",
      "command": "node \"C:/Users/David/Desktop/Microscopy AI - David/team-pulse/ai-hook.js\"",
      "async": true
    }]}],
    "Stop": [{"hooks": [{
      "type": "command",
      "command": "node \"C:/Users/David/Desktop/Microscopy AI - David/team-pulse/ai-hook.js\"",
      "async": true
    }]}]
  }
}
```

The hook forwards prompts, selected tool inputs and responses, and completion messages. It silently drops failed reports. File filters cannot remove sensitive information pasted into prompts, tool output, commit messages or ordinary source files. Share only material intended for the team.

The hub keeps the last 500 events in memory. The append-only `data/events.jsonl` contains the full event history on disk. Working-tree snapshots stay in memory. Stop the hub before removing the history after the event. Run `node test.js` for isolated local checks.

## Team board

A shared list of questions, answers and decisions that every teammate's Claude reads and writes. It shows at the top of the dashboard.

```sh
node board.js ask "Which sample do we use for the demo?"
node board.js answer 1 "Gold on carbon"
node board.js decide "Autofocus is scored on the held-out seeds only"
node board.js list
```

`board.js` reads `PULSE_HUB`, `PULSE_NAME` and `PULSE_KEY` from the environment or from `pulse.json`, like the Claude hook.

To have Claude Code receive new board items by itself, add a second `UserPromptSubmit` hook to the same settings file. Leave out `"async"`: this hook's text has to reach Claude.

```json
{"hooks": [{"type": "command", "command": "node \"C:/path/to/team-pulse/board.js\"", "timeout": 5}]}
```

At each prompt Claude then gets the items its session has not seen, and is told how to answer. Items arrive at a person's next prompt, not instantly. A new session receives the last 20 items. Board text is written by other people's AIs: the hook labels it as shared notes, not instructions. Everything on the board is visible to the whole team.
