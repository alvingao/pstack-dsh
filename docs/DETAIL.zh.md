# pstack for DeepSeek Harness（中文）

pstack 是 poteto 为编码智能体打造的工程方法论。本插件把它移植到 DeepSeek Harness：61 个技能（含 DSH 原生 `/deslop`）、23 个 playbook、两份委派角色说明，以及按会话保持的粘性模式。

**致敬：** pstack 由 Lauren Tan（[poteto](https://x.com/poteto)）创建，以 MIT 许可证发布在 [`cursor/plugins`](https://github.com/cursor/plugins)。上游：<https://github.com/cursor/plugins/tree/main/pstack>。本仓库是独立移植，方法论和文字均来自 poteto。

## 使用

- `/poteto-mode <任务>`：把任务匹配到一个 playbook，并按步骤需要运行其他技能。
- `/pstack-mode on`：让 poteto-mode 在本会话每轮生效；`/pstack-mode status` 查看状态，`/pstack-mode off` 关闭。resume 和 fork 后状态保留。
- `/pstack-profile <name>`：只在本会话使用该 profile 的角色路由；`/pstack-profile off` 回到文件里的激活 profile；`/pstack-profile status` 查看当前选择。resume 和 fork 后状态保留。
- **输入框胶囊**位于输入框左侧工具行。左半段切换 pstack 模式，右半段只为本会话选择 profile。两段都发送同样的斜杠命令，因此命令可以作为 Chat 行出现。选择不会修改路由文件。没有可用 profile 时右半段显示 **未配置**，并提示 `/setup-pstack` 与 Configure 页面；读取选项失败时显示 **不可用**。
- `/setup-pstack`：发现 DSH 授权的模型路由，询问推理预算，并把命名 profile 写入 `.dsh/pstack-models.json` 或用户级 `~/.dsh/pstack-models.json`。
- **Plugins → pstack** 行的 **Configure** 页面编辑同一份 profile，切换激活的 profile，并按会话的授权目录校验路由。未保存的草稿保存在标签页的 sessionStorage 中，在同一标签页里再次打开同一文件时会恢复。
- `/poteto-help`：把问题路由到正确的技能、playbook 或指南页面。
- 所有内置技能都可以用 `/name` 调用；模型也可以直接读取 `<pstack-root>/skills/<name>/SKILL.md`。

## DSH 映射

插件会在每个加载的技能前附上 DeepSeek Harness 标头与当前角色路由，把 Cursor 的工具、子代理字段、路径和模型 slug 映射到 DSH。完整说明见 `docs/harness/dsh.md`。

- 子代理使用 `subagent`；没有 `subagent_type`、`readonly`、`run_in_background` 或 `environment` 字段。
- 隔离使用 `git worktree`，不再有 Cursor cloud agents。
- 模型角色使用精确的 `provider`/`model`/`reasoning_effort` 路由；`inherit-parent` 表示三项都不传。
- Bugbot 在非琐碎 PR 中由 `skills/poteto-mode/playbooks/opening-a-pr.md` 的根会话扁平盲审对抗评审修复循环（blinded adversarial review-fix loop）替代，cleanup 通过后先打开非草稿 PR，再在已打开的 PR 上运行该循环并在报告 ready 前完成收敛（Autopilot-full 和 Autopilot-stack 在报告 code-ready 前完成），`/deslop` 作为 DSH 内置技能提供，`/loop` 对应 `create_goal` 与 `schedule_create`；其余 Cursor 独有功能（如 Automations）会写一行 `Skipped on DSH: <step>. <reason>.` 后跳过。

## 限制

- 技能和上游指南是英文；只有项目文档是中英双语。
- pstack 的模型多样性取决于 DSH 的 Subagent Model selection 设置。只授权一条路由时，面板席位会重复，供应商多样性降低。
- 会话的模型选择策略在创建时采样；修改后需要新建会话。
- DSH 会话日志是 zstd 压缩的；无法读取日志时，依赖 transcript 的步骤会写一行跳过。
- `make-bot-ui` 和 benny automations 是 Cursor 独有功能，仅为参考保留，在 DSH 上跳过。
- Cursor 插件清单仅为追溯保留，DSH 会忽略。

## 许可证

MIT；原始版权 (c) 2026 Lauren Tan，移植修改版权 (c) 2026 pstack-dsh contributors。见 `LICENSE` 和 `NOTICE.md`。
