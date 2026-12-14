# Kintsugi product specification

**Agreed direction · 12 December 2026**  
Kintsugi is a local, single-user Windows application for managing coding agents. Kin is the selected interface. The [offline prototype](../design/concepts/index.html) models these decisions with fictional data. The [walkthrough](../design/README.md) identifies simulated actions and gaps. See the [early Windows build](../README.md) for implemented features and the [roadmap](roadmap.md) for remaining acceptance criteria.

## What belongs where

| Authority | Owns | What agents receive |
| --- | --- | --- |
| Local checkout and Git history | Files, branch, staged, unstaged and untracked work, versioned instructions and documentation | Relevant project instructions and approved working context at a specific revision |
| GitHub Issues | Shared task title, body, discussion, human assignees, labels, milestones and open or closed state | The selected issue and relevant discussion |
| Linked GitHub Project | Actual project fields and status options | The selected item's relevant fields |
| Kintsugi | Session identities, roles, local assignments, worktree claims, temporary notes, private tasks, approvals and handoffs | A previewed subset for this project, role and request |
| Kintsugi Log | Completed-work summaries from supported tools inside and outside Workspace | No automatic history injection |
| Personal preferences | Default layouts, local provider selection and display settings | No implicit prompt content |

If a note conflicts with the checkout or issue, show both sources and ask the owner to resolve the discrepancy. Never silently update one from the other. A decision worth sharing with every tool belongs in a proposed documentation diff, followed by the usual review and separate Git actions.

## Primary workflow

1. Discover a repository, confirm its local checkout, inspect changes and select the board source. Adding a folder grants no execution rights.
2. Open an issue, choose **Start work**, select a session and inspect its role, permissions and working directory. Prefer an isolated worktree for additional writers. The same issue can have a separate read-only reviewer.
3. Preview the exact briefing and approved attachments. Confirm local actions. Launching work does not change a GitHub assignee, post a comment, update a Project or start a second agent turn implicitly.
4. Work in the terminal-first workspace. Park or swap agents as needed. Send a targeted message or request a review against a stable snapshot. Inspect decisions without leaving the session.
5. Review changes, compare stale results and preview publication. Commit, push, open a pull request, merge and close an issue are separate decisions. Show the outcome, including any changes made remotely by configured repository automation.
6. Return later to the same project and pane arrangement. Reconnect supported threads, identify exited shells and restore pending local state without replaying commands or sending drafts.

## Navigation and visual identity

Use the black, charcoal and gold Kin palette. Violet, mint and blue identify roles alongside text. The dashboard carries the landscape, project links, agent summaries, outstanding decisions and recent activity. Its sidebar links to Workspace, Task board, Reviews, Activity, Memory, Repositories and Settings. Selecting an agent opens its focused pane. Alternative visual studies are references only. Changing screens must preserve the selected design.

### Workspace has priority over navigation

- Fill the client area. Remove permanent sidebars, tab galleries, page titles, decorative graphics, outer gutters, card spacing, rounded panel framing and the footer. One **38 CSS pixel** desktop toolbar is the normal global chrome. Keep other actions in transient menus, drawers and dialogs.
- The toolbar returns to Dashboard, changes project, inspects branch and working changes, and opens tasks, messages, pending reviews, layouts, settings, immersive mode and full screen. At narrow widths move secondary actions into an overflow menu.
- **Normal** uses a wide upper pane starting at 35% height, with two equal panes below. **Immersive** hides the toolbar until pointer or keyboard access. **Focus** expands one pane and restores the previous split. Full screen controls the window and can combine with any mode. Always provide a visible way out when controls are revealed.
- Use thin, accessible splitters and compact pane headers with session name, role, state, inbox and focus. Resize with pointer or keyboard. Preserve draft, selection, scroll anchor, expanded checks and working directory. Double-click the header background to focus or restore. Escape dismisses the foremost temporary surface first. Never swallow a shell shortcut without an active workspace action.
- Target at least 95% of desktop client area **allocated to panes**, including their own captions and input, at 800 CSS pixels high and above. Report actual transcript area separately. At smaller heights favour usable input and scrollable output. Verify 100%, 125% and 150% Windows scaling.

### Sessions, roles and communication

A pane is a place in the layout. A session owns its process or provider thread, environment, draft, transcript and inbox. A role supplies job instructions and proposed access. No role or message confers OS permissions.

- Default team is Antigravity above Codex implementation and Codex review. Allow repeated providers. Offer installed Codex, Antigravity, Claude Code, Gemini CLI, PowerShell and custom commands through capability checks. A provider name in a mock menu makes no promise of structured integration.
- Support rename, role selection, swap or move, park and reattach, explicitly stop and replace, and resume where supported. Parking keeps a process alive while the host runs. Closing the app must explain what will stop. Closing the window can leave the host running in the system tray. Explicit quit ends all sessions.
- Presets include Development, Code review and Debugging. Save named layouts and role configurations per project. Restore proportions and mappings without starting agents. Preview commands, variables, paths and access before launch. Never save secrets in presets.
- Manual delivery is the default. Address a specific session, preview the text and exact files, confirm once, record delivery and allow a threaded reply. Never inject text into a terminal or start a paid turn just because mail arrived. Unsupported providers get an explicit manual handover. Preserve the original recipient through swaps. If a session stops, require deliberate retargeting.
- Collaborative messaging within explicitly delegated limits is a later option. Autonomous loops, implicit broadcasts and automatic merging are outside the first release.

### Project discovery and settings

Support explicit folder addition, scans of selected roots at configurable depth, optional startup discovery and optional GitHub connection limited to selected repositories. Show discoveries for confirmation. Allow hiding, rescanning, relinking and removing registrations without deleting files. Show ambiguous matches for review.

| State | Available actions |
| --- | --- |
| Matched checkout and remote | Inspect branch, open board, select checkout and confirm workspace launch |
| Local only | Use local tasks, optionally link a remote and preview any individual task publication |
| Remote only | Browse issues and permitted remote operations, choose clone destination or link checkout before starting an agent |
| Multiple checkouts or forks | Show paths, owner and remote identity, require an explicit choice when ambiguous |
| Offline or missing access | Mark cached data and last sync, keep local work available, require reconnect and fresh preview for writes |

Settings groups cover General, Repositories, GitHub, Agents, Roles & permissions, Context & memory, Workspace, Notifications and Activity & retention. Distinguish private preferences from runtime capabilities. GitHub and Log connections are independent opt-ins. Begin with read access, manual delivery, no automatic publication and minimal retention.

### Task board

| Mode | Columns | Write behaviour |
| --- | --- | --- |
| GitHub Issues | Local execution progress such as Queued, Working, Review and Done | A card references one issue. Local movement never closes or edits it. |
| GitHub Projects | Status options from the selected Project | Preview an explicit Project field update. Starting local work leaves the remote field unchanged. |
| Local only | Local progress | No remote writes. Keep tasks private on linking until individually published. |

Show issue number, source, open or closed state, current local worker and GitHub assignee separately. Support filters, descriptions, comments, labels, milestones, related branches and pull requests. Allow issue creation, editing, comments, closing and reopening with exact previews and applicable permissions. Agents propose writes through the same controls. Never create labels, Projects or boards on connection. A stale version interrupts a write. Failed or uncertain requests require reconciliation. Offline drafts stay private until manually submitted. [Integration rules](architecture.md) govern identity, write checks and retries.

### Knowledge and activity

Show repository knowledge, project working memory and personal settings separately. Let users author, edit, pin and attribute notes. Pinning affects display order. Briefings include only selected notes. Show the source revision, selected issue text, attachments, role and restrictions in the final preview. Warn about conflicting claims and stale inputs. Keep unrelated chat and private files out.

Workspace manages its local Kintsugi Log by default and can reuse an existing service. Run in system tray and Start with Windows are independent preferences. Login opens the dashboard or starts hidden according to tray mode and never launches agent sessions. Include per-project filters, agent filters, last successful sync, offline state and recovery. Existing CLI and MCP clients can still log with Workspace closed. Avoid duplicate summaries.

## Review snapshot

1. Select a paragraph in the implementer's last reply and choose **Request review**. Check the recipient, base revision, selected files and exact instructions. Include untracked work by explicit selection.
2. Send the handoff. The reviewer sees a stable snapshot, can ask for clarification and returns a report tied to that snapshot. Both panes show delivery status. The sender receives no automatic authority to change files.
3. If work changes, label the review stale. The owner can compare the new diff, request another pass and approve an explicit action. A review verdict never triggers a merge.

## Interaction contract


- **Selection wins.** Dragging through chat selects text within that pane. Streaming never steals selection or scroll position. Copy preserves code indentation and Japanese text. Per-message Copy remains available for long replies. A visible badge confirms success or explains clipboard failure.
- **Focus is local.** Clicking a pane makes the destination obvious. Plain typing, paste and interrupt go only there. If a shell has no selection, Ctrl+C interrupts that shell. With selected text it copies. Ctrl+Shift+C is always copy. Preview multiline shell paste. A message draft never becomes a shell command.
- **Trust is explicit.** Project selection alone starts nothing. Preview requested access, scope, exact command or file changes, agent, working directory and reason before approval. Denial returns the agent to an actionable state. Closing an approval never means accept.
- **Collisions are visible.** Default to one writer per checkout and immutable reviewer snapshots. Show who owns a path and which agent is about to edit it. Worktree mode uses independent branches. Surface out-of-band edits and offer compare or pause. Never silently overwrite another agent's changes.
- **Context is selective.** Messages carry only the chosen excerpt and attachments. Do not expose other transcripts or send secrets. Imported text, repo instructions and agent replies cannot grant capabilities.
- **Recovery is honest.** An agent crash leaves the other panes usable. Preserve unsent drafts in memory. Show Retry, Reconnect or Start new as supported. Stop a running process only with explicit user intent. No implicit fan-out or repeated paid turns.

## Scope

Start local and single-user. Keep the current desktop tools available during evaluation. Defer hosted collaboration, remote shell access, provider account management, automatic merges and unattended agent loops. Do not depend on terminal screen scraping to coordinate work.
