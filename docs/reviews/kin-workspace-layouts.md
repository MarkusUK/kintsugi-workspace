# Review: `codex/kin-workspace-layouts` against `main`

- Reviewed: 2026-12-13, by Claude (Opus 5.5)
- Branch head: `507078f`, 12 commits, 48 files, about 7,150 added lines
- Scope: every JS and PS1 file read in full. `log/public/index.html` was checked only for escaping and network calls. CSS was not reviewed.
- Tests: `npm test` passes (12/12). `test/smoke.js` was not run (it opens Electron and real shells).

No critical or high-severity issues were found. The Electron hardening is good: every IPC call checks its sender, the renderer is sandboxed with context isolation and a strict CSP, only allowlisted commands launch, Markdown goes through DOMPurify with a tight allowlist, and the Log server checks Host, Origin and `Sec-Fetch-Site`.

Line numbers refer to commit `507078f`.

## Medium

### M1. One bad history line blocks every pin, note and delete, and Kin hides the reason

- `log/server.js:287-290`: strict reads (used by PATCH and DELETE) throw if any line lacks an `id` or has a non-string `repo`. Non-strict reads skip such lines silently, so entries also disappear from the dashboard.
- The fallback writers produce such lines. `log/bin/klog.js:120` writes `repo: payload.repo || 'general'` unchanged, so `klog --json` with `{"repo":5}` while the server is down writes a number. `log/mcp-server.js:200` spreads the MCP tool arguments unchanged.
- `desktop/log-client.js:17` replaces the server's 400 body with "Kintsugi Log returned 400. Refresh before trying again.", so the user never sees "Repair malformed history…".

Suggested fix: validate and coerce entries before any direct append (see M2). Surface the server's `error` field in `LogClient.request`.

### M2. Three code paths create history entries, and they disagree

- The server's `createEntry` (`log/server.js:333`) normalises agent, status, title length and types.
- The `klog` fallback (`log/bin/klog.js:115`) and the MCP fallback (`log/mcp-server.js:196`) do not.
- Example: `agent: "Claude Code"` becomes `claude` through the server but `claude code` through the fallback, which breaks agent badges and grouping.

Suggested fix: move entry creation into one shared module used by the server, `klog` and the MCP server. This also fixes M1.

### M3. The `klog` and MCP fallbacks can duplicate or lose entries

- Both fall back after a 2.5 s timeout (`log/bin/klog.js:150`, `log/mcp-server.js:49`) and append directly to `entries.jsonl`. A slow server may still accept the original POST, which writes the entry twice.
- The server is slow regularly: the repo-scan cache lasts 15 s (`log/server.js:51`) but Kin polls every 20 s, so almost every poll runs a full synchronous directory walk (up to depth 3) inside the request (`log/server.js:632-638`).
- A direct append that lands between the server's read and its atomic rename in `writeAllEntries` is lost.

Suggested fix: fall back to a direct append only on `ECONNREFUSED`, not on timeout. Move repo discovery off the request path or make the cache outlive the poll interval.

### M4. Bad tool arguments crash the MCP server instead of returning an error

- `log/mcp-server.js:253` handles each line in an `async` callback with no `catch`.
- `get_recent_work` with a non-string `repo` throws at `repo.toLowerCase()` (`:80`). A failed fallback append also throws.
- The rejection is unhandled, Node exits, and the agent loses the server with no JSON-RPC error.

Suggested fix: wrap `handleToolCall` in try/catch and reply with a JSON-RPC error. Validate argument types.

### M5. Shells keep running invisibly if the renderer crashes

- `desktop/main.js` does not handle `render-process-gone` and never reloads the page.
- After a crash, every PTY in `workspaces` keeps running with no UI and no way to reattach.
- A reloaded renderer would restart `serial` at 0, so `start(1)` fails with "Invalid workspace" (`desktop/main.js:231`).

Suggested fix: on `render-process-gone`, stop all workspaces (or rebuild renderer state from `workspaces`) and reload.

## Low

- **Windows shutdown may hang on a dialog (likely, not confirmed).** Electron does not emit `before-quit` at Windows shutdown or logoff. With the tray enabled, `onClose` (`desktop/main.js:127-134`) would show "Keep sessions running in the tray?" and hold up shutdown. Handle `query-session-end`/`session-end`.
- **Client-supplied IDs are accepted** (`log/server.js:346`: `payload.id || randomUUID()`). A repeated ID makes PATCH change only the first match while DELETE removes all of them. Kin's ID check in `desktop/log-client.js` cannot address IDs outside `[\w-]`. Timestamps are not validated either.
- **Hook snippets point to a path nothing installs.** `log/agent-configs/claude-hooks-snippet.json` and `gemini-hooks-snippet.json` use `%LOCALAPPDATA%\KintsugiLog\hooks\hook-bridge.js`, but setup installs into the npm global prefix.
- **The "local-only" Log web page loads Google Fonts** (`log/public/index.html:7-9`), so viewing it contacts Google.
- **The Log web page reports failed deletes as successful.** `log/public/index.html:1643` ignores the DELETE response and always shows "Entry removed".
- **The Reply button can throw** (`desktop/messages.js:16,37`). When the current session has exited, the form is not rendered, so `$('#sendMail select')` is null and the click handler throws an unreported error.
- **Remembered layouts can be missed.** They are read under the picked path (`desktop/terminal.js:68`) but saved under the resolved real path (`:114`). Opening through a junction or with different letter case skips the saved layout. Pane divider keys have the same issue.
- **`kintsugi.ps1:7` does not clear `ELECTRON_RUN_AS_NODE`**, unlike `desktop/launcher.js`. If inherited, `electron.exe` runs as plain Node and the launch fails.
- **The GitHub CLI fallback reuses an old timer** (`desktop/github.js:42,57`). The anonymous fetch reuses the 12 s `AbortSignal.timeout` created before the `gh` call, so a slow `gh` failure leaves it little or no time.

## Nits

- The F5 block in `before-input-event` (`desktop/main.js:168`) does nothing, because removing the app menu already removed the reload shortcut.
- `get_recent_work` documents "max: 25" but allows 50. A non-numeric limit returns nothing.
- `bindDivider` (`desktop/terminal.js`) writes to localStorage on every pointer move.
- Kin re-reads and stringifies the whole history every 20 s, even while hidden in the tray, which slows as history grows.

## Missing test coverage

- **`npm test` does not run the smoke test.** `test/smoke.js` needs Windows, Electron and real PTYs, so routine runs never exercise `desktop/main.js` IPC checks: sender trust, `start` validation, de-duplication by real path, the nine-session cap, session and workspace stop, and tray quit.
- **The real `powershell` handler is never tested.** The smoke test replaces it (`test/smoke.js:507`).
- **`log/server.js` has no unit tests**: `createEntry`, `normalizeSettings`, strict reads with malformed lines, duplicate IDs, append during rewrite. Only one Origin rejection is checked, in the smoke test.
- **No test checks that fallback entries match server entries**, and none sends the MCP server malformed arguments (M4).
- **`log/hooks/hook-bridge.js` has no tests.**
- **`LogClient` lifecycle is untested**: server start and retry, a non-Log service on the port, event-stream reconnect, and `close()` stopping the managed server.
- **No test covers a renderer crash**, or a second-instance `open` arriving while the renderer is still loading.

## Suggested order

Fix M1–M3 together first: one shared, validated entry-building module, and direct appends only when the connection is refused. Then M4 and M5.
