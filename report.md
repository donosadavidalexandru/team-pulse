Built **Team Pulse** in this folder with all eight requested files, no npm dependencies, and no build step.

- Live Git activity, working-tree changes, and clickable diffs
- AI flow diagram with animated connections and expandable messages
- Shared-key authentication, sensitive-file filtering, and persistent history
- Responsive dashboard with light and dark modes

**`node test.js` passed**, including authentication, SSE, history recovery, Git filtering, and Claude hook mappings.

Start with [README.md](README.md) for setup and [report.md](report.md) for testing details.

Browser access was unavailable, so visual verification remains outstanding, along with real multi-laptop, macOS, and Claude Code testing.

**Security note:** The shared key protects writes. Anyone who can reach the hub can read its dashboard, so use a trusted network.

No commits or pushes were made.