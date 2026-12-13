# Kin prototype guide

Open [index.html](concepts/index.html) from the concepts folder. Kin is the default. All data lives in the tab. Reload to reset. The browser can enter real full screen on request. Commands, messages, permissions, scanning, Git operations and GitHub writes happen only in the simulation.

## Workspace first

[Open Workspace](concepts/index.html#1/workspace) · [Desktop preview](concepts/Kin-Workspace.jpg)

- The gold mark returns to Dashboard. The project selector switches checkouts. Inspect the branch or change count for a sample working tree. The right side opens the board, inbox, decisions, layouts, settings, immersive mode and full screen. A menu takes secondary actions on narrow windows.
- Drag either divider or focus it and use arrow keys. Double-click the empty part of a pane header or select its expand icon. Escape restores the split. Full screen depends on browser support. Use **Alt+Shift+I** to toggle immersive mode. Move to the top edge or focus toolbar controls to reveal it. Escape exits immersive mode after focus mode is cleared.
- Type an unsent draft. Choose the session name, swap with another pane and check the draft follows the session. Switch agent, park the old session and resume it from another header menu. **Stop and replace** deliberately removes it from the parked list. Try the Development, Code review and Debugging presets. Each parks the current team first.
- Select a short passage in one pane and open its envelope. Check the editable text and sender. Choose a different session, optionally include tracked changes, preview and deliver. Open the toolbar inbox and reply. The demo simulates a local receipt. It never starts an agent turn.
- Open [Reviews](concepts/index.html#1/reviews), inspect the two sample sprites, choose **Review decision** and decline or allow once. Check the outcome in [Activity](concepts/index.html#1/activity). The review remains associated with the original session after a swap.

## Repositories and boards

[Repositories](concepts/index.html#1/repositories) · [Task board](concepts/index.html#1/board) · [Settings](concepts/index.html#1/settings)

| Sample project | Try this |
| --- | --- |
| Yokai Quest | Open #184, choose **Start work**, pick a session and checkout, check the context and preview the briefing. Confirm and inspect the assigned pane. Returning the card to Done leaves GitHub state separate. |
| Kintsugi Log | Open the Projects board and preview a status change. It needs simulated write permission. |
| Kotoba | Create a local task. Link the sample remote from Repositories. The task becomes a private draft pending publication. |
| Website | Browse issues before a checkout exists. Simulate cloning, then choose whether to open the workspace. |
| Ink Garden | Under Settings → Repositories, set roots and depth. Save and scan, review the sample result and explicitly add the project. |

### Exercise GitHub write boundaries

1. Start in read-only mode. Create an issue, preview it and choose **Keep draft**.
2. In [GitHub settings](concepts/index.html#1/settings/2), allow write previews and save. Return to the board, edit the draft, preview and confirm. The fixture receives a sample issue number.
3. Open the issue, propose a comment or edit and choose **Simulate a conflicting edit**. Check that the previous preview cannot overwrite the newer version. Reload the issue and inspect the teammate's comment.
4. Assign a published issue to a writer in a new worktree. Return to its card and select **Propose PR**. Confirm the sample title and branch pairing. The issue remains open. Try closing and reopening separately from local progress.
5. Disable simulated online access. Cached cards remain visible. Reconnecting never publishes a draft.

### Context and preferences

Use [Memory](concepts/index.html#1/memory) to switch projects, add or edit a working note and pin it. In Settings → Context & memory, choose whether to preselect pinned notes. Check the actual selection in the issue launch preview. The authority model is described in the [product spec](../docs/product.md).

Settings also covers display density, provider examples, roles, layout, message notices and Log availability. Turn off sample Log history and check that Workspace still opens. The provider and role lists illustrate candidate capabilities. The sample account, connection and access switches are fixtures.

## Visual contract

- Use warm black and charcoal, parchment text and gold for attention. Pair violet, mint and blue agent markers with names and written states. Use Segoe UI for controls, Georgia for display headings and Cascadia Mono or Consolas for output, with Japanese system fallbacks.
- Keep the landscape, logo and wave motifs on management screens. Reserve workspace space for input and output. A 38px toolbar leaves 95.25% of an 800px desktop window for pane rectangles. Pane headers and input consume some of that space.
- Preserve native selection and keyboard focus. Use real controls for splitters and explicit confirmation for publication. Keep the most common actions in reach when panes stack.

## Prototype boundaries

No PTYs, provider sessions, account grants, real snapshot isolation, GitHub connectivity or durable storage exist here. Issue editing uses a small set of example labels, milestones and assignees. The PR preview assumes a sample branch and main as its base. Real branch and pull request operations, live stale snapshot detection, configurable launch profiles, message automation, background survival and migration are engineering work. The [roadmap](../docs/roadmap.md) defines the checks that replace simulations.

## Earlier explorations

The [five-study gallery](concepts/index.html#0) is available from General settings. The [original three-pane study](index.html) preserves the early review walkthrough. Use Kin for current requirements.

[Dashboard](concepts/Kin.jpg) · [Workspace](concepts/Kin-Workspace.jpg) · [Board](concepts/Kin-Board.jpg) · [Reviews](concepts/Kin-Reviews.jpg) · [Repository manager](concepts/Kin-Repositories.jpg) · [GitHub settings](concepts/Kin-Settings.jpg)
