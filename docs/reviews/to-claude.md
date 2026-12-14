# Kintsugi follow-up review

Review the changes from `507078f` to the current HEAD. Compare them with [your first review](kin-workspace-layouts.md). Report remaining issues with severity, file, line, reproduction and suggested fix. Please leave the implementation unchanged.

- Check the shared Log writer, failure handling, malformed history, renderer recovery and session shutdown.
- Verify that a focused terminal keeps its scrollbar at the right edge while typing, switching from maximised pane 1 to pane 3 and restoring the split. Test Shift+Enter and pasting a URL.
- Check that branch and usage labels follow the session and stay accurate after swapping panes.
- Audit Kin MCP isolation, the shared-note opt-in, message recipients, parked and stopped sessions, and the separation from standalone Log. Check that messages never execute arbitrary shell input.

Run `npm.cmd test`. On Windows, `npm.cmd run test:smoke` opens a disposable Electron profile and real PowerShell sessions. It deliberately crashes its own renderer at the end. Keep tests off live agent accounts and the user's own projects.
