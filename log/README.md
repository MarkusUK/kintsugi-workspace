# Kintsugi Log

For [Workspace background mode and migration](../README.md#run-in-the-background-on-windows), use the desktop settings and setup commands in the parent folder. The desktop app reuses an existing Log service or starts this bundled one. The instructions below are for standalone use. The CLI and MCP server append offline entries only when the service refuses a connection. After a timeout, check Activity before retrying. The standalone server exposes `log_agent_work` and `get_recent_work`. The [workspace tools](../README.md#share-memory-and-messages-through-mcp) require a connected Kin pane.

## Agent integrations

Choose one route per task. The global instruction block uses the MCP tool if available and falls back to klog. After installing the package, point an agent's stdio MCP configuration at `kintsugi-mcp` or use Node with the absolute path to `mcp-server.js`. See the [example configuration](agent-configs/mcp-config-snippet.json) and adapt its paths. The [optional hook bridge](hooks/hook-bridge.js) is for clients configured to deliver completion events. The desktop setup command does not enable hooks, edit MCP settings or schedule a background task.

## Standalone installation

1. Extract this folder to a permanent location, e.g. `C:\Dev\kintsugi-log`.
2. Open PowerShell or Windows Terminal inside that folder and run:
   ```powershell
   npm install -g .
   ```
   This registers `klog`, `kintsugi-server`, `kintsugi-hook` and `kintsugi-mcp` cleanly via npm.
3. Optional — wire the 6-line logging rule into `~/.claude/CLAUDE.md`, `~/.gemini/GEMINI.md`, and `~/.codex/AGENTS.md`:
   ```powershell
   npm run configure-agents
   ```
4. Start the dashboard:
   ```powershell
   kintsugi-server
   ```
   Open **http://127.0.0.1:4789** in your browser.

## Optional Windows login task for standalone use only

Skip this task if Workspace manages Log. Its Windows startup setting already starts the bundled service.

Use Windows **Task Scheduler** (`Win + R` -> `taskschd.msc`):
1. Click **Create Basic Task...** -> Name it `KintsugiLog`.
2. Trigger: **When I log on**.
3. Action: **Start a program**
   - **Program/script:** `C:\Program Files\nodejs\node.exe` (verify with `where.exe node`)
   - **Add arguments:** `C:\Dev\kintsugi-log\server.js`
   - **Start in:** `C:\Dev\kintsugi-log`
4. Finish, then open the task's **Properties**:
   - Under **Settings**, uncheck *Stop the task if it runs longer than 3 days*.
   - Under **Conditions**, uncheck *Start the task only if the computer is on AC power*.
