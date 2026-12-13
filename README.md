# Kintsugi Workspace

A local Windows workspace for coordinating coding agents across repositories. **Kin is the selected design.** This repository contains an interactive browser prototype, design decisions and implementation specs. Desktop development has not started.

## Open Kin

Double-click [design/concepts/index.html](design/concepts/index.html) in Explorer. No server, installation or account is required. All projects, GitHub data, terminal output, agents and messages are simulated. Changes stay in this tab until reload.

| Start here | What to try |
| --- | --- |
| [Workspace](design/concepts/index.html#1/workspace) | Resize the split, maximise a pane, switch providers, park a session and preview a message. |
| [Repositories](design/concepts/index.html#1/repositories) | Inspect matched, local-only and remote-only projects. Preview a scan, link or clone. |
| [Task board](design/concepts/index.html#1/board) | Choose an issue, preview the briefing and start a simulated assignment. |
| [Settings](design/concepts/index.html#1/settings/2) | Toggle simulated write access, test conflicts and try offline mode. |
| [Reviews](design/concepts/index.html#1/reviews) | Inspect a one-time permission request and see the result in Activity. |

![Kin's edge-to-edge three-pane workspace](design/concepts/Kin-Workspace.jpg)

GitHub owns shared issues and linked Project fields. Kintsugi owns local sessions, execution progress and coordination. Repository instructions and versioned documentation travel with the code. Kintsugi Log remains independently usable.

## Development references

1. [Prototype walkthrough and limitations](design/README.md)
2. [Product specification](docs/product.md)
3. [Architecture and integration boundaries](docs/architecture.md)
4. [Milestones and acceptance checks](docs/roadmap.md)
5. [Handover and decision record](HANDOVER.md)

The next engineering task is a controlled latency benchmark on disposable data. The mock does not measure a real terminal or validate live integrations.
