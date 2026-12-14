## Local Activity Dashboard (Kintsugi Log)
Whenever you finish a meaningful coding task, feature, bugfix, or refactor in any repository, log a concise summary to the local Kintsugi dashboard before giving your final reply:
- If the `log_agent_work` MCP tool is available, call it with `agent`, `model`, `title`, `summary` (Markdown bullets), and `filesChanged`.
- Otherwise, run `klog` in the terminal (it auto-detects the repo name, path, git branch, and modified files):
  `klog --agent <claude|gemini|codex|antigravity> --model "<model>" --title "<short headline>" --summary "<concise bullet summary>"`
- Keep the title under 100 characters and skip logging trivial Q&A turns where no code or files were changed.

## Workspace Coordination (Kin MCP)
When running inside a Kintsugi Workspace pane with the `kin` MCP server connected:
- Always use the `kin` MCP tools (`list_sessions`, `send_message`, `get_messages`, `get_project_memory`, `save_project_memory`) to coordinate with other agents or panes in the workspace.
- Never use `psmux`, `tmux`, or shell commands to inspect, scrape, or send input to other panes.
- Call `list_sessions` first to discover sibling session IDs, use `send_message` (with `replyTo` when replying) to message another pane, and call `get_messages` to read your Kin inbox.
