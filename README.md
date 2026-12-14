# Kintsugi Workspace

Kintsugi (Kin) is a Windows desktop app for working with coding agents across local Git repositories.

## Set up a Windows PC

Use Windows 11, Git for Windows and Node.js 24 LTS with npm. The minimum Node version is 22.12. Sign in to GitHub with an account that can clone this repository. On a managed work PC, check that your organisation allows Electron, PowerShell, and your chosen agent CLIs.

Open **Command Prompt** in a folder you can write to, such as your user folder. Run these commands one at a time.

```bat
git --version
node --version
npm.cmd --version
git clone https://github.com/MarkusUK/kintsugi-workspace.git
cd kintsugi-workspace
npm.cmd ci
npm.cmd run install:launcher
kintsugi
```

The first install downloads Electron and the Windows terminal dependencies. If Windows cannot find `kintsugi`, launch **Kintsugi** from Start, or run `npm.cmd start` from the checkout. Check that the folder printed by `npm.cmd prefix -g` is on your user PATH and reopen Command Prompt. Keep the checkout in place.

1. Open **Settings → Repository discovery**, add the parent folder of your projects and select **Save and rescan**. The **+** beside Projects can also add an individual folder.
2. Choose a trusted checkout, select **One pane → PowerShell**, then **Start workspace**. Type `git status` to verify the working folder. Kin uses Windows PowerShell for its panes even if you installed it from Command Prompt.
3. Install and sign in to any agent CLIs you want separately on this PC. Check that `codex`, `claude`, `agy` or `gemini` launches in Windows PowerShell. For private repository issues, install GitHub CLI and run `gh auth login`. Kin does not transfer credentials, project notes, profile settings or history between computers.
4. For a second Codex account, run the following in a **new Command Prompt**. Sign in with the second account, close the prompt, then fully quit Kin from the tray and reopen it. Select the matching Codex home in each pane.

```bat
set "CODEX_HOME=%USERPROFILE%\.codex-account2"
if not exist "%CODEX_HOME%" mkdir "%CODEX_HOME%"
codex login
```

5. *(Recommended for automatic activity logging)* Run `npm.cmd run setup -- --apply` in the checkout to install the global `klog` / `kintsugi-mcp` commands, add the logging instructions for Claude, Codex, Gemini, and Antigravity (`~/.gemini/config/GEMINI.md`), and register the `kintsugi-log` MCP server in Antigravity (`~/.gemini/config/mcp_config.json`). Restart any open agent panes afterwards.

To update later, finish any running work, choose **Quit Kintsugi** from the tray, then run `git pull --ff-only` and `npm.cmd ci` in the checkout. Reopen Kin from Start. If you separately installed the Log commands, run `npm.cmd run setup -- --migrate` to update that copy as well.

## Launching and using Kin

After this one-time setup, search for **Kintsugi** in the Windows Start Menu or use the following commands from any directory.

| Command | Result |
| --- | --- |
| `kintsugi` | Open or restore the dashboard window |
| `kintsugi tray` | Start Kin in the background when tray mode is enabled |
| `kintsugi open` | Preview a workspace in the terminal's current folder |
| `kintsugi open "C:\GitHub\my repo"` | Preview a specific checkout |
| `kintsugi agents` | Preview the current folder in fullscreen mode |
| `kintsugi --help` | Show launcher commands |

The launcher uses the current checkout and its local Electron installation. Keep this folder in place. The setup command creates a Start Menu shortcut and a `kintsugi.cmd` file in your npm command directory, which must be on PATH. Add `-- --desktop` to the setup command for an optional desktop shortcut. Run setup again if the checkout moves. It leaves your PowerShell profile and existing `agents` command alone. You can still use `npm start` in the checkout for development.

In **Settings → Repository discovery**, add parent folders like `C:\GitHub` and select **Save and rescan**. In **Open workspace**, search for a specific project and choose it by name and path. The split-pane button beside a project in the sidebar goes straight to its launch options. Choose a layout and a command for each pane, then select **Start workspace** to launch them immediately. **Browse folders** still works for unlisted projects.

Use the menu button beside the Kintsugi logo to collapse the sidebar to icons. In a workspace this hides the sidebar completely. Use the menu button in the workspace toolbar to bring it back. Kin remembers the setting across launches.

Windows minimise, maximise and close controls share the top row with Kin. Drag the empty part of the toolbar or the Kintsugi logo to move the window. Double-click a draggable area to maximise or restore it.

**Repositories** shows a green dot and terminal count for running workspaces. Select **Return to workspace** to reopen the same panes, including any parked sessions. If every shell has exited, the workspace remains available until you stop it.

- **Dashboard and Activity** read the local Kintsugi Log service. Search, filter, pin, annotate, copy, create or delete entries. Shared history and scan settings take effect immediately. Settings and Repositories control discovery.
- **Projects** — the sidebar shows the shortcuts that fit, including your selected project. Use **All** for the full repository list. Use the sidebar plus button to add a local folder without changing your scan settings or starting agents. Select a project to open its overview, activity, board, notes or workspace. **Open on GitHub** opens the project’s GitHub origin in your browser. Removing a shortcut keeps its history and files. Scanning may still discover the same folder.
- **Task board** stores private tasks per checkout or in a personal inbox. Set a worker, filter by worker and move tasks through Queued, Working, Review and Done. Assignment is a local label and starts no processes. Project records live in the desktop profile’s local storage, unencrypted and separate from Log.
- **GitHub Issues** load alongside local tasks when you open a project's Task board. Kin reads the checkout's GitHub `origin` and requests open issues using the existing GitHub CLI sign-in when available. Public issues also work without the CLI. For private repositories, sign in with `gh auth login`. Use **GitHub Issues** to supply a missing origin, **Issue settings** to change repository or state, or **Local only** to hide issues. Issue content stays in memory. Only progress, local worker and issue ID are retained for the selected project. Moving to Done changes only local progress. GitHub handles creation, comments, edits and closing in your browser after confirmation.
- **Memory** keeps attributed project notes. Pinning changes order. **Include in briefing** selects a note for manual preview and copy. **Share with connected agents** is a separate, persistent choice for MCP. Existing notes start private.
- **Workspaces** open beside the sidebar. Use the **+** in the workspace toolbar to open another folder, then use the folder dropdown or Dashboard to switch. Reopening the same folder returns to its existing workspace. Full screen hides the sidebar and Windows frame. **Dashboard** takes you home and **Activity** opens the project journal. Both leave full screen and keep the shells running.
- **PowerShell** — select **Open PowerShell window** on a project page or in launch options to open an independent Windows PowerShell window in the folder. It stays open when Kin quits. For a shell inside Kin, select **One pane** and **PowerShell**.
- **Pane setup** offers one pane, two side by side, two stacked, three in the original split or four in a 2×2 grid. Only selected panes start. For Antigravity, select **agy**. Kin checks PowerShell first, then tries `%LOCALAPPDATA%\agy\bin\agy.exe`. For two Codex accounts, choose **codex · .codex** and **codex · .codex-account2** in separate panes. Kin lists matching home folders at startup and sets `CODEX_HOME` separately for each selected shell. **codex · shell default** uses your usual environment. Check the account in each CLI before working. Tick **Remember layout, commands and environments** to reuse that mapping for the folder.
- **Pane controls** let you drag dividers or double-click a heading to zoom. Alt+Shift+I hides the toolbar. Escape restores the split or toolbar. Click a session name to swap panes, park a shell, start another, resume a parked session or stop one. Each workspace supports up to nine running shells. Parked and background processes can still write to disk. Use one writer at a time in a shared checkout. **Stop workspace** ends only that folder’s sessions. Quitting ends all workspaces after confirmation.
- **Messages** are local to one workspace. Select terminal text if desired, click the pane’s envelope, choose another running pane and review the text before sending. The receiving session’s envelope shows an unread count, even after a swap. Open it to reply or copy the message for manual paste into the agent. Kin never types a message into a terminal. Automatic Codex prompts require separate, one-time activation below. Messages stay in memory until the workspace stops.
- **Existing Log installation** works immediately. Kin reuses the service on 127.0.0.1 port 4789 and leaves it running. If absent, Kin runs the bundled server for the app lifetime. Existing instructions, MCP and `klog` keep working. Offline CLI entries append to `~/.kintsugi-log/entries.jsonl`. Back up this folder before experimenting. The service is local and unencrypted, so avoid logging secrets.
- **New machine** — run `npm run setup` to preview. Opt in with `npm run setup -- --apply` to globally install the bundled CLI tools if klog is absent and add missing rules for Codex, Gemini and Claude. Existing files are backed up before appending. Restart those agents. The commands install as a copy independent of the source checkout. See [Log](log/README.md) for optional MCP, hooks and a standalone service. Use one logging route per task to avoid duplicates.
- **Isolation** — set both `KINTSUGI_DATA_DIR` and a free `KINTSUGI_PORT` in the same environment for both the server and clients. A running service on the selected port owns the history. Quit Kin before changing ports.
- **Checks** — `npm test` checks the issue adapter, launch environments and agent setup with disposable fixtures. `npm run test:smoke` drives the actual Electron window via Playwright using a temporary profile, history and Git repo. It tests all five layouts, concurrent workspaces and parked sessions. Browser and external window requests are intercepted. Your usual PowerShell profile runs. No agent CLIs are started.

## Terminal shortcuts and status

**Shift+Enter** sends a modified Return through the Windows console. In prompts that support multiline input this adds a line. **Enter** submits. **Ctrl+V**, **Ctrl+Shift+V** and **Shift+Insert** paste clipboard text. Kin asks before pasting multiple lines. A clipboard containing only an image can still use the agent’s media shortcut.

Each pane shows the branch of its shell directory. The label follows the session when you swap panes. Shells start in one checkout and share its branch. To work on different branches at once use separate Git worktrees. The label follows PowerShell directory changes and cannot see an internal directory change inside an agent subprocess.

Codex panes show the last available **5h percentage remaining**. Hover for the reading and reset times. Kin checks recent local Codex rate-limit events for that home every 30 seconds. Only the percentage and timestamps reach the dashboard. A reading may lag, particularly after an account switch. The meter disappears when there is no valid five-hour reading. Other CLIs retain their native usage displays.

## Share Memory and messages through MCP

In **Open workspace**, tick **Connect Codex and Claude to shared Memory and session inboxes via MCP**. This adds a per-session `kin` server to those launches. No global MCP setup is required. A remembered layout also remembers this choice. Other providers, including agy, keep the manual envelope workflow.

- In **Memory**, edit a project note and tick **Share with connected agents**. Connected agents can read it with `get_project_memory`. The server asks agents to check shared notes and mail before work. You can also explicitly ask them to do so. `save_project_memory` appends an attributed shared note. It cannot replace or delete existing notes. Removing sharing stops future reads, but cannot recall content already seen.
- In the first pane, try “Use Kin to list sessions. Ask the other Codex account to review branch feature/login and send findings back here.” The agent uses `list_sessions` and `send_message`. Check the target account and session number when there are multiple matches. Envelopes show the same history. Messages stay with their original session when panes are swapped or parked.
- By default the recipient checks with `get_messages` on its next turn. You can ask it to wait for up to 45 seconds using `waitSeconds`, or ask “Check Kin mail and reply to the sender.” Use `replyTo` with the original message ID for a threaded reply. Reading in Kin does not consume the agent's inbox. Stopping a workspace clears messages and disconnects its tools.
- For **one automatic Codex prompt**, open the receiving pane’s envelope, expand **Codex inbox prompt**, paste that thread’s UUID from `/status` and select **Enable once**. The next agent message queues a fixed inbox check with `codex queue` under the receiving account. This can use tokens. It requires a CLI with queue support and a loaded thread. A queued prompt does not guarantee execution. Verify the reply in the envelope. Re-enable for another prompt. Kin never forwards the message body as a shell command.
- Use only trusted checkouts and agents. Processes in a connected pane can use its local connection. Treat messages and notes as untrusted input. Keep credentials out of both. Your model provider receives whatever context its agent reads. GitHub Issues remain separate from the MCP tools.

## Run in the background on Windows

**Settings → Windows** has two independent controls. **Run in system tray** is on by default. Closing the window leaves the local Log endpoint available. Click the gold icon or launch Kin again to return to the same window. Right-click the icon and select **Quit Kintsugi** to stop the app and its managed server. An external server remains under its original owner's control. If the tray icon cannot be created, Kin opens visibly.

**Start with Windows** is off by default. Enabling it registers the current user's Workspace executable and checkout path for sign-in. With tray mode on it starts hidden. Otherwise it shows the dashboard. Neither path launches any terminals. Disable startup before moving the checkout, then enable it again in its new location.

Use `npm run tray` for a one-off background launch that outlives the terminal. The normal `npm start` command opens the dashboard. If Kin is already running, launching it normally restores its window.

### Retire a previous Log checkout

1. Keep `~/.kintsugi-log`, including `entries.jsonl` and `settings.json`. This folder holds the shared history and scan settings.
2. Preview with `npm run setup`. If the commands link to an old checkout, run `npm run setup -- --migrate` from the Workspace root. This installs a verified npm copy of the bundled tools. It leaves agent instructions, source files, history and running processes alone. Repeat after updating the bundled tools to refresh the global copy.
3. For custom integrations that refer directly to the old directory, point MCP at `kintsugi-mcp` or the bundled `log/mcp-server.js`, and update any direct hook paths. Restart clients that have a running MCP process.
4. If you used a separate scheduled task, turn it off and stop its standalone Log process when retiring it. Start Workspace. **Settings → Kintsugi Log** shows **Managed by Workspace** once Kin owns the server. Verify a new entry in Activity before archiving the old checkout. You do not need to run a second service or uninstall the global `kintsugi-log` npm package, which supplies the commands.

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
