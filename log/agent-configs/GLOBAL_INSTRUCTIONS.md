## Local Activity Dashboard (Kintsugi Log)
Whenever you finish a meaningful coding task, feature, bugfix, or refactor in any repository, log a concise summary to the local Kintsugi dashboard before giving your final reply:
- If the `log_agent_work` MCP tool is available, call it with `agent`, `model`, `title`, `summary` (Markdown bullets), and `filesChanged`.
- Otherwise, run `klog` in the terminal (it auto-detects the repo name, path, git branch, and modified files):
  `klog --agent <claude|gemini|codex|antigravity> --model "<model>" --title "<short headline>" --summary "<concise bullet summary>"`
- Keep the title under 100 characters and skip logging trivial Q&A turns where no code or files were changed.
