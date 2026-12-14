# Roadmap and acceptance checks

The [Kin walkthrough](../design/README.md) is a design baseline. Its fixtures do not satisfy the live acceptance checks. The [early Windows build](../README.md) implements parts of several milestones. Smoke checks do not establish the benchmark or production acceptance criteria.

## 0 · Measure the problem

Use an isolated scratch project. Compare one terminal, the current psmux layout and a small rendering experiment on the same Windows machine. Record display size and scaling, process versions and hardware. Repeat three times.

- Replay identical text including code, Japanese, emoji, long lines and progress redraws. Run two streams while typing in the third. Repeat after 10,000 lines of history.
- Separate key-to-paint latency, event-to-visible-output latency, provider wait and process startup. Measure CPU, renderer memory and scrollback growth after five minutes. Use matching workloads and report p50 and p95.
- Select and copy a 20-line excerpt across a scroll boundary while new output arrives. Compare normalized line endings and all other characters exactly. Test each pane, zoomed and split.
- Provisional goals are p95 local input feedback below 100 ms, zero misrouted keystrokes in 100 focus changes and stable memory after history limits are reached. Compare with the baseline before committing to a stack.

**Exit** · A benchmark report identifies the bottleneck or explains what remains uncertain. No live account or production repository is needed.

## 1 · Terminal-first shell and project registry

Implement the Kin dashboard and workspace with disposable PowerShell sessions, scoped project discovery, trust preview, typed host operations and layout persistence. Keep switching projects independent of process launch.

- Scan nested, inaccessible, same-name and missing folders, a junction and a Git worktree. Match SSH and HTTPS remotes, show ambiguous forks and confirm discovery starts nothing.
- At 800 CSS pixels high and above, verify at least 95% of normal desktop content goes to pane rectangles, with one 38px global bar. Record transcript area too. Check normal, immersive, focus and full screen at 100%, 125% and 150% scaling. Verify keyboard exit, split resizing and restoration of draft, scroll and selection.
- Change directory and environment in one pane, flood another, interrupt only the focused session and restart. Verify independent state and no command replay.

## 2 · Session and provider lifecycle

Add capability-negotiated Codex threads, terminal fallbacks, stable session identity, roles and presets. Test synthetic provider events before live sessions. Support streaming Markdown, copying, tool details, cancellation, approval and resume.

- Swap two panes mid-turn, park and reattach a busy session, change its name and test an explicit replacement. Verify drafts and approvals follow the original session. An unavailable provider or expired login must leave other panes usable.
- Interleave two requests, deny one and disconnect mid-turn. Restore supported threads without silently repeating actions. Test unsupported read-only enforcement and disclose fallback limits.
- Check that selecting a preset only prepares a launch. Confirm process disposition on close and evaluate background hosting separately.

## 3 · Reviews, messaging and working memory

Implement Git inspection, single-writer claims, worktree creation, exact review snapshots, addressed inboxes, explicit delivery, receipts, replies, project notes and context previews.

- Review a branch with zero new commits, one staged edit, one unstaged edit, approved new files and an excluded private file. Change an input and detect a stale review. Deny a request and close one without granting access.
- Swap, park and replace recipients during delivery. Verify no retargeting, no automatic paid turn, no shell injection and no duplicate retry. Verify manual handover on a provider without an inbox.
- Try simultaneous writers, out-of-band edits, conflicting notes and untrusted instructions. Confirm the approved briefing excludes unrelated notes, transcripts and secrets. Promote a decision through a documentation diff.

## 4 · GitHub and the task board

Build local-only tasks first. Add an opt-in, selected-repository connection, read-only Issues, explicit mutations, optional Project mappings and issue-to-session launch. Validate with fixtures then a disposable repository under explicit authorisation.

- Exercise local-only, matched, remote-only, forked, renamed and multiply checked-out repositories. Browse an authorised remote before cloning. Verify relinking retains private tasks and never publishes them automatically.
- Verify issue identity across refreshes, pagination, issue versus pull request filtering, human versus agent assignments and dynamic Project field mappings. Mark local work done without closing an issue. Change Project status only through a preview.
- Preview creation, edits, comments, labels, milestones, closing, reopening and pull request creation. Test read-only, revoked scope, stale fields, timeouts after submission, duplicate clicks, rate limits and offline drafts. Reconcile unknown outcomes before retrying.
- Launch from an issue with selected context, a branch or worktree and an explicit worker. Reject an incompatible checkout claim. Connect a review and proposed pull request to the original issue without auto-publishing.

## 5 · Activity, packaging and recovery

Bring the existing logging components into the product behind the compatibility boundary in [architecture.md](architecture.md). Keep the standalone dashboard and existing logging tools usable. Add setup, settings, notifications and return-to-work recovery.

- Check existing history, CLI and MCP writes, selected path and custom port with a disposable data copy. Log external work with Workspace closed. Ensure one summary per task even after reconnect or restart.
- Open offline, inspect last successful sync, restore handoffs without resending and reconnect without blocking input. Verify private memory, issue state and activity stay distinct.
- Confirm scoped retention, credential exclusion and rollback before migrating any installation.

## 6 · Daily use

Repeat milestone 0, compare measured regressions, test keyboard-only use, screen readers, high contrast, reduced motion and Japanese text. Package for a fresh Windows profile. Test an ordinary development week before deciding on distribution.

## Deferred

Remote shells, hosted collaboration, multi-user sync, unattended agent chains, automatic merges and public distribution have no committed schedule. Evaluate delegated messaging and broadcast only after single-recipient delivery, spending controls and auditability are proven.
