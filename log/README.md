# KINTSUGI LOG (AV-Clean Package) // 金継ぎ記録

This package contains **only plain Node.js and HTML files** — no `.bat`, `.ps1`, `.vbs`, or `wscript.exe` launchers.

## Install (3 Commands)

1. Extract this folder to a permanent location, e.g. `C:\Dev\kintsugi-log`.
2. Open PowerShell or Windows Terminal inside that folder and run:
   ```powershell
   npm install -g .
   ```
   This registers `klog`, `kintsugi-server`, and `kintsugi-mcp` cleanly via npm.
3. Optional — wire the 6-line logging rule into `~/.claude/CLAUDE.md`, `~/.gemini/GEMINI.md`, and `~/.codex/AGENTS.md`:
   ```powershell
   npm run configure-agents
   ```
4. Start the dashboard:
   ```powershell
   kintsugi-server
   ```
   Open **http://127.0.0.1:4789** in your browser.

## Auto-Start on Windows Login (Without VBS / Antivirus Triggers)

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
