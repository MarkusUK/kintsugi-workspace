# Architecture proposal

The boundaries below implement the [product decisions](product.md). The [early build](../README.md) uses Electron, plain renderer JavaScript, node-pty and xterm.js. The architecture below is the longer-term target, pending milestone 0 measurements. Verify installed CLI versions and capabilities before binding adapters. The HTML mock has no backend.

## Process model

```text
Desktop window · React + TypeScript
 ├─ Layout, focus and keyboard routing
 ├─ Chat renderer                     Terminal renderer · xterm.js
 └─ Git, inbox and activity views
                  │ typed, narrow IPC
Local host · Electron main + worker processes
 ├─ Session manager ── Codex App Server via stdio
 │                  └─ One PTY per shell via node-pty / ConPTY
 ├─ Project registry ── local discovery, checkout mapping, trust
 ├─ Project coordinator ── Git, worktrees, snapshots, permissions
 ├─ Context builder ── selected sources and provenance
 ├─ GitHub adapter ── Issues, optional Projects, pull requests
 ├─ Message broker ── local inbox and optional MCP adapter
 └─ SQLite ── layouts, decisions, receipts, pending actions
                  │ optional loopback connection
            Kintsugi Log (bundled or external)
```

Keep the renderer unprivileged. Use context isolation, sandboxing and a restrictive content policy. Expose specific operations through preload, validate every payload and sender, and scope access to a registered project and pane. Never give rendered Markdown direct Node, filesystem or arbitrary IPC access. Sanitize links and keep raw HTML disabled. Ask before opening external destinations.

## Why this stack

- **Electron, React, TypeScript.** Test Windows packaging and native module compatibility early. CSS variables can carry the existing Kintsugi theme. Tailwind and shadcn/ui are optional implementation aids. Avoid a component dependency until a real use case appears.
- **Terminal adapter.** [xterm.js](https://xtermjs.org/) renders the grid. [node-pty](https://github.com/microsoft/node-pty) bridges each shell to [Windows ConPTY](https://learn.microsoft.com/en-us/windows/console/creating-a-pseudoconsole-session). Propagate dimensions on resize, drain output independently, batch paints and bound scrollback. Each launch gets a fresh environment copy and an explicit working directory. Separate processes still share the user's OS permissions.
- **Codex adapter.** Evaluate the [Codex App Server protocol](https://developers.openai.com/codex/app-server/) for structured events, history, approval requests and thread resume. Start over local stdio, negotiate capabilities, bind each session to a thread ID and route by thread and turn. Validate the installed version before relying on any method name. Keep authentication provider-managed. Offer a terminal fallback when structured integration is unavailable.
- **Local storage.** SQLite under the application data directory stores workspace definitions, pane assignments, provider thread IDs, decisions, handoff receipts and schema version. Keep chat history provider-owned initially. Exclude credentials, process environments and full terminal captures. Keep drafts in memory until retention is decided.
- **Rendering.** Isolate each pane's update queue. Coalesce deltas per frame, cache completed Markdown, window long histories without unmounting active selections and keep expandable tool output bounded. Preserve the viewport anchor on inserts. Pause live following when the user scrolls away. Measure provider wait separately from UI latency.

## Identity and lifecycle

Keep stable IDs for project, checkout, workspace, pane, session, role, provider thread and turn. A pane references a session. Session records hold the canonical working directory, launch profile, project, actual access, thread or PTY identity and current state. A role is a versioned instruction preset. Resolve effective access against owner policy and verified provider support at launch. Use separate message, activity and approval IDs. Never identify an agent by a pane number or display name.

Move and swap rebind pane references in one transaction. Park detaches rendering and keeps draining bounded output in the running host. Reattach restores the same session. Replace requires an explicit park or stop choice, a new identity and fresh approval checks. After a failed replacement, offer recovery of any parked session. Stopping a recipient invalidates its pending grants. Do not transfer messages, drafts or tool calls to the replacement. Persist layout geometry separately from session liveness. Tray mode hides the window and keeps the existing host and PTYs alive after confirmation. Quitting ends those sessions. Windows sign-in never recreates them.

Keep high-volume output off dashboard state updates. A toolbar overlay must not resize terminals when it appears. Send final PTY dimensions on split changes, maximise and restore. Preserve active selections and scroll anchors. Test on a real display before counting the desktop target as met.

## Repository registry

- Scan only chosen directories to the configured depth. Bound work, handle inaccessible or missing paths, skip dependency directories and avoid following junctions outside the root. Recognise both Git directories and worktree pointer files. Discovery never executes repository commands, hooks or startup instructions.
- Resolve canonical checkout paths, Git common directory, worktree identity, remotes and upstream. Normalise SSH and HTTPS URLs to host and owner/repository, stripping credentials and the optional .git suffix. Confirm remote identity using the host and immutable repository ID when authorised. Preserve path and remote associations across renames. Names alone never link projects.
- One remote may have multiple clones or worktrees. Treat forks, multiple remotes and local-only projects as separate until explicitly reconciled. Show each candidate and branch. Validate the selected path, trust, destination and dirty state again before launch, clone or worktree creation. Unregistering leaves the directory intact.

## GitHub adapter and board consistency

Use a narrow host adapter with capability checks for selected repositories and, separately, selected Projects. Prefer a GitHub App with user authorisation. Resolve token lifecycle and OS credential storage during the integration milestone. Never pass service tokens into Markdown, generic renderer IPC, agent prompts, logs or the workspace database. Keep task reads usable with read-only access. Request write access only when needed. Check the actual installation, user and resource permissions, including organisational restrictions. Connected status alone is insufficient.

Model the three board modes in [product.md](product.md). Use these records.

| Record | Identity and ownership |
| --- | --- |
| Issue cache | Host, repository ID, issue ID, current number and URL, last observed revision, fields, fetch time and access scope. GitHub owns shared values. |
| Project item | Project ID, item ID, field ID, option ID and observed value. Refresh the schema instead of matching a column by title. |
| Local execution | Project, checkout, issue reference or local task UUID, session ID, role, claim, worktree, branch and progress. Keep independent of GitHub assignees. |
| Proposed change | Local operation ID, actor, action, exact target and payload, observed version, approval scope, attempt status and confirmed receipt. |
| Draft | Private ID and payload. No remote identity until successful, reconciled publication. Linking a project never bulk-publishes drafts. |

**Reads.** Page results, refresh on demand and on bounded intervals, honour rate limits and use conditional requests where supported. Separate pull requests from issue results. Cache selected data with provenance and last successful sync. Distinguish offline, rate-limited, unauthorised and missing. Invalidate access-scoped data on sign-out or revoked permissions. An expired cached result cannot authorise a write.

**Writes.** Preview the operation and target account, repository, issue or Project field, old and proposed values and posting identity. Re-read relevant versions, permissions and fields before dispatch. Expire approval on drift, display the remote version alongside the local draft and require a fresh decision. Use server-side preconditions when supported. A last-second re-read alone cannot prevent a simultaneous edit. Apply the smallest patch, fetch the result and surface any discrepancy. Serialize conflicting local intents and reject duplicate clicks.

**Retries.** Track proposed, confirmed, submitting, succeeded, rejected, conflicted and unknown outcomes. Recover uncertain creations, comments and pull requests by checking remote evidence and asking for reconciliation when ambiguous. Never blindly repeat a non-idempotent request. Keep unsent drafts local on reconnect. Closing an issue, moving a Project item, editing labels, publishing a comment, opening a pull request, pushing and merging have distinct approvals. Do not assume a Project status update has no downstream automation.

References for implementation include the [Issues API](https://docs.github.com/en/rest/issues/issues), [GitHub Projects](https://docs.github.com/en/issues/planning-and-tracking-with-projects/learning-about-projects/about-projects) and [GitHub App authorisation](https://docs.github.com/en/apps/using-github-apps/authorizing-github-apps). Verify exact operations against the chosen API version during implementation.

## Context builder

Resolve the local repository instructions and relevant documentation, approved issue fields and comments, selected file or diff references, explicit notes, role, working directory, ownership warnings and permissions. Attach each source's project, author where known, revision or hash, scope and retrieval time. Show the resulting payload, omissions, destination session and execution cost boundary before starting. Recheck scope on send. Treat issue text, repository files and agent output as untrusted data that cannot change permissions. Never concatenate an issue body into a command. Allow follow-up reads through project-scoped tools with the same checks. Do not ingest complete logs or other transcripts by default. Promotion from private memory creates a proposed documentation diff.

## Handoff contract

A request has a unique ID, project ID, author, recipient, timestamp, purpose, message, snapshot reference, access scope and optional reply-to ID. Use stable IDs even when a pane is renamed. Store one delivery record per recipient. Model queued, delivered, acknowledged, answered, cancelled and failed states. Deduplicate retries and never silently route to a new session occupying the old pane.

A review snapshot records the base commit, worktree identity, staged and unstaged patches, approved new files, content hashes and exclusions. Include binary metadata and a read-only copy where needed. Detect newly changed inputs on return. Keep a user-readable handover file fallback for terminal-only agents. A provider without an inbox can receive a copyable message or path. Mark it delivered only after confirmation. Never inject text into a live shell.

Use a local broker with an optional per-session MCP adapter for session discovery, inbox listing, reading, message and review proposals, selected context sharing and replies. These are proposed capabilities. Validate adapter support before enabling them. Check the calling session's project and role on every request. The owner approves recipients and context before sending. Limit reply depth and request size. Broadcast creates separate deliveries. No message can approve its own tools.

## Shared files and approval boundaries

Use [Git worktrees](https://git-scm.com/docs/git-worktree) for parallel writers on distinct branches. In a shared checkout, file ownership is advisory unless a provider can actually enforce restrictions. An unsandboxed terminal must visibly say so. If read-only enforcement is unavailable, offer a disposable copy and disclose the limitation. Do not claim an ordinary worktree is a security boundary.

Approval records bind agent, action, exact arguments, canonical working directory, project and snapshot. Expire after use, cancellation or scope changes. Never persist broad approvals by default. Reject traversal and paths resolving outside an approved root, including through junctions. Show a diff before reconciliation and require a separate decision for commit, push or merge.

## Packaging boundary

Workspace owns the lifetime of its bundled Log child. It reuses a healthy external Log service on the configured loopback port and leaves that service running on quit. If no service is listening, the host starts the bundled server and disconnects its IPC channel at shutdown. Dashboard reconnects can recover from service loss. The standalone browser dashboard and server remain available for compatibility.

The [command migration](../README.md#retire-a-previous-log-checkout) replaces the npm link with a packed copy of the Workspace tools. It leaves the history format and location unchanged. The old source directory is retained for rollback. If required, quit Workspace and install the previous commands again from that checkout. Preserve the data folder separately. Any future storage migration requires a verified backup and comparison of counts and entry IDs.

## Existing Kintsugi Log

The local reference implementation in `kintsugi-log-clean/kintsugi-log-clean/server.js` defaults to port 4789 and accepts a configurable port. Check the actual local installation before connecting. Start with explicit opt-in and a loopback-only endpoint.

| Operation | Proposed use |
| --- | --- |
| GET /api/health | Display connected or offline state |
| GET /api/entries?repo=…&limit=… | Read recent project summaries and confirm path when names collide |
| GET /api/events | Optional refresh hint after a reconnect |
| klog CLI or log_agent_work | Write one concise summary via the agent's existing workflow |

Use one writer per completed task. Avoid duplicating entries agents already send. Never forward raw transcripts, environment variables or command output. Dashboard downtime must not block editing. Keep project memory separate from the activity feed.

Further reading includes [Electron's security checklist](https://www.electronjs.org/docs/latest/tutorial/security).
