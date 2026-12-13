# Kintsugi Workspace

A local Windows workspace for coordinating coding agents across repositories. **Kin is the selected design.** The early desktop app runs on Windows with Node 22.12+ and Git. Development has been tested with Node 24.

## Run the desktop app

```powershell
npm ci
npm start
```

Choose **Workspace**, select a trusted directory and review the three commands before starting. Or run `npm run workspace -- "C:\GitHub\my-repo" --fullscreen` here. From any directory, `& C:\GitHub\kintsugi-workspace\kintsugi.ps1 -Fullscreen` opens the same preview for the current folder. An optional profile shortcut is `function kin { & C:\GitHub\kintsugi-workspace\kintsugi.ps1 -Fullscreen }`. This leaves your existing `agents` command alone.

- **Dashboard and Activity** read the local Kintsugi Log service. Search, filter, pin, annotate, copy, create or delete entries. Shared history and scan settings take effect immediately. Settings and Repositories control discovery.
- **Projects** — use the sidebar plus button to add a local folder without changing your scan settings or starting agents. Select a project to open its overview, activity, board, reviews, notes or workspace. Removing a shortcut keeps its history and files. Scanning may still discover the same folder.
- **Task board** stores private tasks per checkout or in a personal inbox. Set a worker, filter by worker and move tasks through Queued, Working, Review and Done. Assignment is a local label and starts no processes. Project records live in the desktop profile’s local storage, unencrypted and separate from Log.
- **GitHub Issues** on the board optionally loads public issues by owner/repository. Reads are manual, unauthenticated and paginated. Issue content stays in memory. Only progress, local worker and issue ID are retained for the selected project. GitHub handles creation, comments, edits and closing in your browser after confirmation. Moving to Done changes only local progress. Private repositories, native writes and Projects sync remain pending.
- **Memory** keeps attributed notes per project. Search, edit or pin them. Only notes you check appear in the briefing preview, which you can copy and share manually. Filtering a note out deselects it. No notes are added to agent instructions.
- **Reviews** lets you select terminal text and click the shield, or create a request by hand. Review the exact excerpt, save, copy and deliver manually. Record a response or mark a request superseded. Revision and file labels are supplied by you. Kin does not read files, detect drift, verify delivery or send prompts automatically.
- **Workspace** runs three independent Windows PowerShell sessions in one checkout. Choose installed CLI commands per pane, sign in there if needed, drag the dividers or double-click a pane heading to zoom. Alt+Shift+I hides the toolbar. Escape restores the split or toolbar. Click a pane’s session name to swap panes, park the current shell and start another, resume a parked session or stop one. Up to nine shells can run. A parked process can still write to disk. Click the gold logo to leave shells running while browsing. Closing the app stops the sessions after confirmation. Use only one writer at a time in a shared checkout.
- **Existing Log installation** needs no setup. Kin reuses the service on 127.0.0.1 port 4789 and leaves it running. If absent, Kin runs the bundled server for the app lifetime. Existing instructions, MCP and `klog` keep working. Offline CLI entries append to `~/.kintsugi-log/entries.jsonl`. Back up this folder before experimenting. The service is local and unencrypted, so avoid logging secrets.
- **New machine** — run `npm run setup` to preview. Opt in with `npm run setup -- --apply` to globally install the bundled CLI tools if klog is absent and add missing rules for Codex, Gemini and Claude. Existing files are backed up before appending. Restart those agents. Keep the source folder in place for npm's global link. See [Log](log/README.md) for optional MCP, hooks and a standalone service. Use one logging route per task to avoid duplicates.
- **Isolation** — set both `KINTSUGI_DATA_DIR` and a free `KINTSUGI_PORT` in the same environment for both the server and clients. A running service on the selected port owns the history. Quit Kin before changing ports.
- **Checks** — `npm test` checks the issue adapter and agent setup in a disposable home and npm prefix. `npm run test:smoke` drives the actual Electron window via Playwright using a temporary profile, history and Git repo. It starts three PowerShell sessions and one additional temporary session for the parking test. Your usual PowerShell profile runs. No agent CLIs are started.

This is a source build. The broader product specification describes future integrations. The desktop host uses Electron, isolated IPC, xterm.js and node-pty. It has no automatic agent supervision, credential management, worktree isolation or recovery after quitting.

## Open the separate design prototype

Double-click [design/concepts/index.html](design/concepts/index.html) in Explorer. No server, installation or account is required. All projects, GitHub data, terminal output, agents and messages are simulated. Changes stay in this tab until reload.

| Start here | What to try |
| --- | --- |
| [Workspace](design/concepts/index.html#1/workspace) | Resize the split, maximise a pane, switch providers, park a session and preview a message. |
| [Repositories](design/concepts/index.html#1/repositories) | Inspect matched, local-only and remote-only projects. Preview a scan, link or clone. |
| [Task board](design/concepts/index.html#1/board) | Choose an issue, preview the briefing and start a simulated assignment. |
| [Settings](design/concepts/index.html#1/settings/2) | Toggle simulated write access, test conflicts and try offline mode. |
| [Reviews](design/concepts/index.html#1/reviews) | Inspect a one-time permission request and see the result in Activity. |

![Kin's edge-to-edge three-pane workspace](design/concepts/Kin-Workspace.jpg)

GitHub owns shared issues and linked Project fields. Kintsugi owns local sessions, execution progress and coordination. Repository instructions and versioned documentation travel with the code. Kintsugi Log remains independently usable.

## Development references

1. [Prototype walkthrough and limitations](design/README.md)
2. [Product specification](docs/product.md)
3. [Architecture and integration boundaries](docs/architecture.md)
4. [Milestones and acceptance checks](docs/roadmap.md)
5. [Handover and decision record](HANDOVER.md)

The controlled latency benchmark is still pending. The mock does not measure a real terminal or validate live integrations.
