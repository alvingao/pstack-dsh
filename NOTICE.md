# Notice and attribution

**pstack** is created and maintained by **Lauren Tan (poteto)** and published in the
[`cursor/plugins`](https://github.com/cursor/plugins) repository under the MIT License:

- Upstream project: <https://github.com/cursor/plugins/tree/main/pstack>
- Upstream author: Lauren Tan · <https://x.com/poteto>
- Upstream version this port tracks: **0.15.51**
- Upstream commit: [`c6a1d764ee9eb0308ee099e17c04e566c76128b9`](https://github.com/cursor/plugins/commit/c6a1d764ee9eb0308ee099e17c04e566c76128b9)
- Split pstack history: `pstack/` subtree at `8f59e98e88c938113ce4d31ac5d2455858b73ccc`
- License: MIT, Copyright (c) 2026 Lauren Tan (see [LICENSE](./LICENSE))

All skills, playbooks, principles, agents, the guide, and the prose are poteto's work.
The skills and playbooks remain in English. This repository is an independent port to
DeepSeek Harness, not an official Cursor or DeepSeek project.

## What this port changes

- A DeepSeek Harness bundle (`package.json`, `cordis.patch.yml`, `index.js`, `lib/`) that
  exposes the bundled skills through DSH's skill registry.
- Cursor tool, subagent, path, and model vocabulary adapted to DSH, with the mapping in
  [`docs/harness/dsh.md`](./docs/harness/dsh.md).
- A per-session `/pstack-mode on|off|status` command that replaces Cursor Custom Modes.
- A per-session `/pstack-profile <profile>|off|status` command that picks one profile without editing the route file.
- `.dsh/pstack-models.json` or `~/.dsh/pstack-models.json` role routes discovered from DSH's `list_subagent_models`,
  replacing the Cursor model rule file.
- The original Cursor plugin manifests (`plugin.json`, `.cursor-plugin/plugin.json`) are
  retained for traceability. DSH ignores them and `npm` does not publish them.
- Bilingual project documentation (English and Chinese). Ported skills stay English.

The adaptation is layered on top of the upstream pstack history, which is preserved in
this repository's Git history so authorship and provenance remain visible.

## License of this port

The port is distributed under the same MIT License. The original copyright notice is
retained in [LICENSE](./LICENSE), and the modifications are additionally:

Copyright (c) 2026 pstack-dsh contributors
