# Handover · 12 December 2026

## Status

The agreed product direction is [Kin](design/concepts/index.html). Review the [walkthrough](design/README.md), [product contract](docs/product.md), [architecture](docs/architecture.md) and [acceptance checks](docs/roadmap.md). The HTML prototype runs locally with in-memory fixtures. The separate [Windows app](README.md) now supports live Log and Windows terminals. Refer to the README for current capabilities. The milestones below remain the production target. Yokai Quest and the other fixtures must never be opened automatically.

## Decisions to carry forward

| Decision | Reason |
| --- | --- |
| One product, Kin by default | A stable palette and navigation avoid changing designs mid-task. Keep other studies as references. |
| Edge-to-edge workspace with one compact row | Long transcripts, selection and input space take priority over dashboard chrome. |
| Separate pane, session, role and checkout identity | Changing positions or providers must preserve ownership and prevent accidental delivery. |
| Manual, addressed handoffs first | Preserve user control over context, tool approval and paid turns. |
| Local discovery plus optional GitHub | Work without an account. Browse authorised remote work before cloning. |
| GitHub is authoritative for shared issues and linked Project fields | Avoid duplicate backlogs. Assigning an agent, marking work complete and publishing are distinct. |
| Repository knowledge, local notes and personal preferences have separate ownership | Other tools can read durable decisions without exposing unrelated conversations. |
| Kintsugi Log stays independently runnable | Existing external agents and history must survive consolidation. Workspace must tolerate downtime. |

## First engineering session

> Work on milestone 0 only. Use a disposable project and synthetic output. Compare Windows Terminal alone, psmux and a narrow desktop rendering experiment under the same load. Measure input latency, output, text selection, scroll stability, resource use and pane area. Record the machine, versions, method, results and recommendation in docs/benchmark.md. Ask before using a paid service, installing global tools or connecting a real account. Leave my current workspace and running sessions alone.

The existing Windows Terminal and psmux arrangement is one Antigravity terminal above two Codex sessions. We have observed sluggish long chats, inconsistent selection and manual context relay. The bottleneck remains unknown.

## Evidence still needed

- Choose Electron or an alternative such as Tauri from the benchmark. Keep host and UI contracts independent.
- Verify installed provider launch commands, structured interfaces, actual read-only controls, thread recovery and supported inbox mechanisms. Terminal-only fallback must remain useful.
- Measure parking overhead and decide whether a background host should survive window closure. Do not imply that parked sessions survive a host restart.
- Validate the GitHub authorisation flow, resource permissions, Project schema, conditional update behaviour and reconciliation on a disposable repository before enabling writes.
- Check the installed Log service, configurable port, offline append behaviour and history format. Plan a reversible migration with a copy. Do not operate on existing data during development tests.
- Confirm retention windows and credential storage before persistence. Keep raw transcripts out of Kintsugi storage by default.

Record later changes here with evidence. Keep live credentials and session data out of Git.
