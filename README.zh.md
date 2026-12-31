# pstack for DeepSeek Harness（中文）

> "if you want to go fast, go deep first. pstack helps you write less, but higher quality code."

**[pstack](https://github.com/cursor/plugins/tree/main/pstack) 是 poteto（Lauren Tan）为编码智能体打造的工程方法论。** 本仓库把它移植到 **DeepSeek Harness**，插件名为 `@tanyun/pstack-dsh`。所有技能、playbook、原则、角色说明和文字都来自 poteto 的原作；本移植只改动与 Cursor 绑定的部分，让同一套工作流能在 DSH 中运行。

[English](README.md)

## 致敬与来源

pstack 由 **Lauren Tan（[poteto](https://x.com/poteto)）** 创建和维护，以 MIT 许可证发布在 [`cursor/plugins`](https://github.com/cursor/plugins)：

- 上游项目：<https://github.com/cursor/plugins/tree/main/pstack>
- 上游版本：**0.15.51** · commit [`c6a1d76`](https://github.com/cursor/plugins/commit/c6a1d764ee9eb0308ee099e17c04e566c76128b9)
- 本仓库是独立移植，不代表 Cursor 或 DeepSeek 官方。署名和改动清单见 [NOTICE.md](NOTICE.md)。

如果 pstack 对你有帮助，请给[原项目](https://github.com/cursor/plugins/tree/main/pstack)点星。

## 包含什么

- **`/poteto-mode`** 和 **23 个 playbook**：调查、修 bug、性能、hillclimb、运行时与 trace 取证、新功能、重构、原型、视觉一致性、编写技能、eval、babysit、发布、自主运行、autopilot-full、autopilot-stack、会话接管、安全暂停、多阶段计划、worktree 清理、开 PR。
- **61 个技能**：`/how`、`/why`、`/teach`、`/architect`、`/arena`、`/swarm`、`/interrogate`、`/recall`、`/reflect`、`/tdd`、`/deslop`、`/unslop`、`/technical-writing` 等工作流技能，24 个 `principle-*` 原则技能，以及验证、形式化验证、statechart、评审类技能。
- **`/pstack-mode on|off|status`**：按会话保持的粘性模式，替代 Cursor Custom Modes。每轮不会重复注入完整技能，只附一条简短提醒。
- **`/pstack-profile <profile>|off|status`**：只为当前会话选用一个模型路由 profile。文件里的 `activeProfile` 不变，其他会话和新会话照旧使用它。
- **输入框胶囊**：每个会话输入框里都有一个连体的 `pstack` 控件。左半段切换模式，右半段只为本会话选择 profile。它发送同样的 `/pstack-mode` 与 `/pstack-profile` 命令，不写路由文件。没有可用 profile 时显示 **未配置**，并提示运行 `/setup-pstack` 或在 Configure 页面创建。命令可以作为普通 Chat 行出现。
- **动态模型路由**：通过 DSH 发现可用路由，写入项目内的 `.dsh/pstack-models.json` 或用户级的 `~/.dsh/pstack-models.json`；每个角色可以指定路由，未配置时继承当前会话路线。
- **两个委派角色说明**：`agents/poteto-agent.md` 和 `agents/comment-sicko.md`。
- **中英双语文档**。移植后的技能、playbook 和上游指南保持英文。

## 安装

要求：DeepSeek Harness（Desktop 或 Web profile），以及 Node.js 22 或更新版本。

### 从本地目录安装

1. 在 DSH 中打开 **Plugins**，选择 **Add plugin**。
2. 选择本地的 `pstack-dsh` 目录。
3. 确认 **pstack** 这一行处于启用状态。
4. 新建一个会话，让技能目录重新生成，然后输入 `/poteto-help`。

本地目录是链接安装，不会复制。修改 `index.js` 或技能后，需要禁用再启用插件，或重启应用。

### 从 npm 安装（发布后）

```bash
dsh plugin --profile desktop add @tanyun/pstack-dsh
```

目前尚未发布到 npm；发布后该命令才可用。

## 快速上手

```text
/setup-pstack                          配置角色路由和推理预算
/poteto-mode 修复 src/queue.test.ts 里不稳定的测试。先复现，再修复并验证。
/pstack-mode on                        让 poteto-mode 在整个会话中保持开启
/pstack-profile small                  只在本会话使用 `small` 这个 profile
/poteto-help                           不知道该用哪个技能或 playbook 时问它
```

`/poteto-mode` 会把任务匹配到一个 playbook，把步骤复制到 `todo_write`，并按需运行其他技能。好的提示词写清目标和如何判定完成，不要手写技能列表。

## 与 DSH 的对应关系

完整映射见 [docs/harness/dsh.md](docs/harness/dsh.md)。要点：

| Cursor | DeepSeek Harness |
| --- | --- |
| `Task` 子代理、`subagent_type`、`readonly`、`environment` | `subagent` + 角色说明；没有只读/云端字段，隔离用 `git worktree` |
| `Shell`、`Read`、`Write`、`Edit`、`Grep`、`Glob`、`AskQuestion` | `bash`、`read`、`write`、`edit`、`grep`、`glob`、`ask_user_question` |
| Custom Modes | `/pstack-mode on` |
| Cursor 模型 slug | `/setup-pstack` 写入的 DSH `provider`/`model`/`reasoning_effort` 路由 |
| Bugbot | 非琐碎 PR 由 `opening-a-pr.md` 的根会话扁平盲审对抗评审修复循环（blinded adversarial review-fix loop）替代，cleanup 通过后先打开非草稿 PR，再在已打开的 PR 上运行该循环并在报告 ready 前完成收敛（Autopilot-full 和 Autopilot-stack 在报告 code-ready 前完成）；普通 GitHub 评审线程用 `gh` 处理 |
| `cursor-team-kit`（`/deslop`、`control-ui`、`control-cli`） | `/deslop` 已作为 DSH 内置技能提供；UI 与 CLI 验证改用项目的 `verify-*` 技能或真实界面检查 |
| Automations 与其他 Cursor 独有功能 | 跳过后写一行：`Skipped on DSH: <step>. <reason>.`（`/loop` 改用 `create_goal` 与 `schedule_create`） |

技能保留上游的相对引用（如 `../arena/SKILL.md`），以技能加载器打印的基础目录解析。你可以用 `/name` 调用任意技能；模型也可以直接读取 `<pstack-root>/skills/<name>/SKILL.md`。

## 模型路由

DSH 按会话授权子代理模型。要让 pstack 使用 GLM、网关或其他供应商：

1. 在 DSH 中打开 **Plugins → Subagent → Model selection**，启用并勾选允许子代理使用的路由。
2. 新建一个会话。策略在顶层会话创建时采样，已有会话不会自动更新。
3. 运行 `/setup-pstack`。它会调用 `list_subagent_models`，询问 `large`/`medium`/`small` 推理预算，并把每个角色的路由写入 `.dsh/pstack-models.json`（或用户级文件）。
4. 下次加载技能时 pstack 会读取该文件；加载的技能里会列出每个角色的路由，每次 `subagent` 调用同时传 `provider`、`model`、`reasoning_effort`。`inherit-parent` 表示三项都不传。

关闭模型选择时只有当前会话路由可用。Setup 会用同一路由填充所有角色、重复面板席位，并说明供应商多样性降低。即使只有一条路由，推理等级仍然有用：代码和判断可以用 `high` 或 `max`，探索可以用 `low`。

路由文件是版本 2 格式：它保存多个命名 profile，每个 profile 有自己的 `budget` 和 `routes`，其中一个 profile 是 `activeProfile`。打开 **Plugins → pstack** 行的 **Configure** 页面，可以不经对话直接编辑 profile、切换激活的 profile 或修改路由。同一编辑器也在 DSH 设置面板的“pstack 模型”页提供，只编辑用户级的 `~/.dsh/pstack-models.json`。`/setup-pstack` 写入的是同一个文件。

Configure 页面会把未保存的草稿保存在浏览器标签页的 `sessionStorage` 中，按文件路径区分。在同一标签页里再次打开同一文件时，草稿会被恢复。关闭标签页后草稿消失。

## 命令

| 命令 | 作用 |
| --- | --- |
| `/poteto-mode <任务>` | 按某个 playbook 执行一个任务 |
| `/pstack-mode on\|off\|status` | 会话级粘性模式，resume/fork 后仍然有效 |
| `/pstack-profile <profile>\|off\|status` | 只在本会话使用指定的模型路由 profile，resume/fork 后仍然有效 |
| `/setup-pstack` | 发现路由并写入 `.dsh/pstack-models.json` 或用户级文件 |
| `/poteto-help` | 把问题路由到正确的技能、playbook 或指南页面 |
| `/how`、`/why`、`/teach`、`/architect`、`/arena`、`/swarm`、`/interrogate`、`/recall`、`/reflect`、`/tdd`、`/deslop`、`/unslop`…… | 单个技能；见 [`skills/`](skills/) |

## 目录结构

```text
index.js                 DSH 插件入口：技能提供者 + /pstack-mode + 模型 API
lib/skills.js            技能发现与 frontmatter 解析
lib/routes.js            角色路由文件的读取与渲染
lib/mode.js              粘性模式状态、命令、每轮提醒
lib/session-state.js     模式/profile 共享折叠与 pstack 会话投影
lib/models.js            profile 文件格式：解析、校验、写入
lib/models-api.js        /pstack/api/models 的纯 JSON 处理器
lib/session-options-api.js  /pstack/api/session-options 的只读 JSON 处理器
client.js                Plugins → pstack Configure 页面与输入框胶囊（Web 客户端）
cordis.patch.yml         bundle 补丁行
skills/                  61 个内置技能（英文）
agents/                  委派角色说明（英文）
docs/guide/              上游指南（英文）+ DSH 说明
docs/harness/dsh.md      Cursor 到 DSH 的映射
docs/DETAIL.md           插件详情页（英文）
docs/DETAIL.zh.md        插件详情页（中文）
automations/benny/       上游 Cursor Automations 示例（仅供参考）
```

## 开发

```bash
node --test test/             # 提供者、路由渲染、模式状态
node scripts/check-skills.js  # 每个 SKILL.md 可解析且名称合法
```

仓库保留了上游 pstack 的 Git 历史。[UPSTREAM.md](UPSTREAM.md) 列出了手工改编的文件以及同步新上游版本的步骤。Cursor 插件清单（`plugin.json`、`.cursor-plugin/`）保留用于追溯，不会发布到 npm。

## 许可证

MIT。原始版权 (c) 2026 Lauren Tan；移植修改版权 (c) 2026 pstack-dsh contributors。见 [LICENSE](LICENSE) 和 [NOTICE.md](NOTICE.md)。
