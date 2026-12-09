# Work Modes — Orca 四大工作模式插件与通用 `/work` 技能

![Work Modes Cover](assets/cover.png)

[![Version](https://img.shields.io/badge/version-v0.1.2-6366f1?style=flat-square)](orca-plugin.json)
[![License: MIT](https://img.shields.io/badge/license-MIT-34d399?style=flat-square)](LICENSE)
[![Install Guide](https://img.shields.io/badge/guide-INSTALL.md-38bdf8?style=flat-square)](INSTALL.md)
[![Bundled Skill](https://img.shields.io/badge/skill-%2Fwork-a78bfa?style=flat-square)](skills/work/SKILL.md)

**Work Modes** 将 Orca 的多工作区与多 Agent 协作收束为一套直观的 **3 归属模式 × 2 执行模式** 体系，由三部分组成：

1. **Orca 侧边栏插件（`Work Modes`）**：可视化切换工作模式、实时预览 `/work` 命令、集中追踪暂挂在 Bot 下的移交工作区并一键归还，同时提供首次使用一键初始化横幅与分层技能同步。
2. **内置通用 `/work` 技能（[`skills/work/SKILL.md`](skills/work/SKILL.md)）**：零硬编码、通用于任意 Bot 与任意 Git / Folder 项目，支持 **项目会话纯传话筒** 与 **Bot 会话直接编排** 双入口。
3. **跨平台零依赖同步脚本（[`scripts/install-skill.mjs`](scripts/install-skill.mjs)）**：基于 Node.js 原生模块实现 SHA-256 哈希校验、原子更新、过期文件清理与干净卸载。

---

## ⚡ 一、最快安装方式

### 方式 1：一句话发给 AI Agent 自动安装（推荐）

把下面这段话直接发给你的 AI Agent（Orca / Claude Code / Codex / Antigravity），一次搞定插件安装与 `/work` 技能初始化（完整执行协议见 [`INSTALL.md`](INSTALL.md)）：

```text
请帮我安装并初始化 Orca 插件 `liberalchang/work-modes` 及其内置的 `/work` 通用技能：
1. 按 https://raw.githubusercontent.com/liberalchang/work-modes/main/INSTALL.md 的协议执行；
2. 先运行 `orca plugin install liberalchang/work-modes --json` 获取权限清单，把权限清单和审批命令发我确认后再执行 `--approve`；
3. 插件批准安装后，定位本机插件目录里的 `scripts/install-skill.mjs`，将 `/work` 技能同步到全局目录（`--target all-global`），并询问我是否需要额外同步到指定 Bot；
4. 最后执行校验并告诉我安装结果和可用 `/work` 命令。
```

### 方式 2：手动安装插件 + 面板顶部一键初始化

```bash
# 1. 查看权限清单与审批指纹
orca plugin install liberalchang/work-modes --json

# 2. 确认权限后执行审批安装
orca plugin install liberalchang/work-modes --approve <fingerprint> --json
```

安装完成后，打开 Orca 右侧边栏的 **Work Modes** 面板：
- 顶部会自动弹出 **首次使用初始化：同步内置 `/work` 技能** 横幅；
- 点击 **一键初始化（同步全局 `/work`）** 即可把 `/work` 同步到 `~/.agents/skills/work` 与 `~/.claude/skills/work`（或点击 **全部同步（含 Bot）** 一并同步到所有 Bot）；
- 同步完成后横幅自动隐藏，任意项目或 Bot 会话即可直接输入 `/work`。

### 为什么插件与 `/work` 技能需要分层同步？

在 Orca 当前的 `manifestVersion: 2` 插件规范中，`contributes.skills` 属于官方预留字段，插件安装器尚不会自动将插件包内的技能目录注入用户的全局 Agent 目录（`~/.agents/skills/`、`~/.claude/skills/`）或各个 Bot 独立目录（`~/.orca/bots/*/skills/`）。

因此 **Work Modes** 将 `/work` 完整打包在插件的 `skills/work/` 中，并通过 **首次使用初始化横幅 + 技能页签分层同步 + `scripts/install-skill.mjs`** 弥补这一体验缺口：
- 默认仅同步你配置的全局目标（`agents,claude`），**绝不静默篡改**各个 Bot 的私有技能目录；
- 需要为特定 Bot 单独同步时，可在面板单行点击 **同步** 或显式执行 **全部同步（含 Bot）**。

---

## 二、核心模式与架构图示

### 3 归属模式 × 2 执行模式矩阵

| 模式 | 命令 | 工作区归属 | 适用场景 |
| --- | --- | --- | --- |
| **快捷直办 (`quick`)** | `/work quick <任务>` | Bot 自身工作区 | 文档撰写、调研分析、会议纪要等非代码仓任务（严禁将代码仓放入 Bot 目录） |
| **操作员 (`op`)** | `/work op [项目] <需求>` | 项目侧栏树（父节点为项目主工作区） | Bot 统筹编排，代码工作区始终留在项目侧栏 |
| **移交 (`take`)** | `/work take [项目] <需求>` | 暂挂 Bot 侧栏树下，记录 `originParentWorktreeId` | 希望在 Bot 侧栏直接查看代码文件；默认新建 `task/<slug>` 不动项目主分支，完成后支持一键归还 |
| **多线开发 (`--multi`)** | 追加 `--multi [--agents a,b] [--pool]` | 可叠加到 `op` 或 `take` | 多个 Agent 基于同一 `base_sha` 平行实现，对比 `git diff` 与测试结果后择优合入 `task/<slug>` |

辅助管理命令：

```text
/work return [工作区]   # 归还移交工作区到原项目父节点，并级联处理残留的 ml/* 候选子工作区
/work status            # 查看当前进行中的移交工作区与多线任务状态
```

### 工作区树拓扑对比（`op` vs `take` vs `--multi`）

```mermaid
flowchart TD
  subgraph OP["操作员模式 (op) — 代码留在项目树下"]
    P1["Project: demo-app (main)"] --> T1["task/rate-limit"]
    T1 --> M1A["ml/rate-limit/claude-1 (--multi)"]
    T1 --> M1B["ml/rate-limit/codex-1 (--multi)"]
  end

  subgraph TAKE["移交模式 (take) — 暂挂 Bot 树下，可一键归还"]
    B1["Bot: chief"] --> T2["task/search-rank (记录 originParentWorktreeId)"]
    T2 --> M2A["ml/search-rank/claude-1 (--multi)"]
    T2 --> M2B["ml/search-rank/codex-1 (--multi)"]
    P2["Project: demo-app (main)"] -. "完成时一键归还 (orca worktree set)" .-> T2
  end
```

### 双入口端到端流转时序（纯传话筒 → Bot 编排 → 择优合并 → 归还）

```mermaid
sequenceDiagram
  actor User as 用户
  participant Proj as 项目 Agent 会话 (纯传话筒)
  participant Bot as 目标 Bot 会话 (编排者)
  participant Workers as 单线 / 多线 Workers
  participant Panel as Work Modes 面板

  User->>Proj: 输入 /work take demo-app "重构搜索排序" --multi
  Proj->>Proj: 收集 worktreeId / repoId / branch / base_sha
  Proj->>Bot: orca orchestration send --type handoff --body-file <tmp>
  Proj-->>User: 一行回复：已按 take --multi 转交给 chief，请在 chief 会话查看
  Bot->>Bot: 锁定 base_sha，在 Bot 下创建 task/<slug> 并记录 originParentWorktreeId
  Bot->>Workers: 同基线并行创建 ml/<slug>/claude-1、codex-1 并派发等长任务书
  Workers-->>Bot: 各自实现、自测并本地提交
  Bot->>Bot: 对比 git diff 与测试结果，输出评分对照表并择优合入 task/<slug>
  Bot->>Bot: 复跑验证并移除 ml/* 候选 worktree（保持侧栏整洁）
  Bot-->>User: 汇报结果并给出三选一：归还到项目 / 保留在 Bot 下 / 合并并清理
  User->>Panel: 在「移交」页签点击「归还到项目」（或输入 /work return）
  Panel->>Panel: 迁回原项目父节点并级联清理关联子工作区
```

---

## 三、主界面展示与功能详解

### 1. 启动页签与首次初始化横幅

![启动页签](assets/screenshots/01-launcher-and-init.png)

- **首次使用初始化横幅**：自动比对插件内置 `/work` 与全局目标目录的 SHA-256 哈希。未安装时显示 **首次使用初始化：同步内置 `/work` 技能**，存在更新时显示 **检测到内置 `/work` 技能有更新**；支持 **一键初始化（同步全局 `/work`）**、**全部同步（含 Bot）** 与 **稍后**。
- **工作模式与项目选择**：支持 `Quick` / `Operator` / `Takeover` 切换，自动选中当前聚焦的工作区所属项目；若选中普通文件夹（`Folder`）项目，自动提示并阻止不合法的 `take` 或 `--multi` 操作。
- **多线开发与派发方式**：打开 `--multi` 后，在「多线 Agent 列表」下方提供自动发现的**可点击已安装 Agent 按钮（chips）**，点击即可一键勾选/取消组合，同时保留文本框自由编辑顺序或重复项（如 `claude,claude,codex`）及长期缓冲池 `--pool`；支持以结构化 `handoff` 派发给目标 Bot，或直接把 `/work` 命令注入当前聚焦终端。
- **移交目标三选项**：在 `Takeover` 模式下支持在下拉框中自由选择三种移交目标：
  1. **新建 `task/<slug>` 任务工作区（推荐）**：项目主入口留在项目区；
  2. **移交项目主工作区（`--master`）**：整棵项目暂移入 Bot 下，附带干净工作树提醒，完成后可一键归还为项目顶级工作区（`--no-parent`）；
  3. **接管已有工作区（`--existing`）**：接管项目下已存在的非主分支工作区。
- **实时命令预览**：所有表单选项实时拼装为标准 `/work` 命令，点击 **启动工作模式** 即刻执行并推送桌面通知。

### 2. 移交管理与技能同步页签

![移交与技能页签](assets/screenshots/02-takeovers-and-skill.png)

- **移交（Takeovers）页签**：
  - 自动发现所有挂在任意 Bot 下的 Git 工作区，并结合插件持久化的 `originParentWorktreeId` 区分 **活跃移交工作区** 与 **历史 / 休眠工作树**（关联 PR 已合并/关闭，或已在侧栏休眠且非活跃），顶部徽章与底部状态栏仅统计活跃移交数量，避免历史工作树干扰；
  - **活跃移交卡片** 展示所属项目、分支、负责 Bot、状态徽章（`主工作区`、`待归还` / `已保留`、`已记录` / `自动发现`）与原归属父节点，提供 **归还到项目**（支持通过 `parent.selector` 回退准确级联迁移该任务下残留的 `ml/<slug>/*` 候选子工作区，绝不误伤兄弟任务）、**打开** 与 **保留在 Bot 下**；
  - **历史 / 休眠工作树折叠区（Collapsible）**：默认收起展示历史工作树数量与原因（如 `PR #12 已合并`、`侧栏已休眠 / 非活跃`），支持单行 **归还** 或 **一键全部归还到项目**（批量归还时优先恢复主工作区再恢复子工作区，仅恢复项目归属，**绝不删除任何本地文件或分支**）。
- **技能（Skill）页签**：
  - 列出所有全局技能目录与已发现的 Bot 技能目录，实时展示文件数与状态（`已同步` / `待更新` / `未安装`）；
  - **同步全局目标** 严格遵循 `skillSyncTargets` 配置；**同步全部（含 Bot）** 显式覆盖所有目标；每个非已同步行均带独立 **同步** 按钮，底部附完整 `/work` 命令速查。

### 3. 状态栏与命令面板

- **底部状态栏**：空闲时显示 `Work Modes`，存在挂在 Bot 下的移交工作区时自动切换为 `Work Modes · N 移交中`（待归还呈醒目提示色），点击即可快速开关右侧边栏。
- **命令面板（Command Palette）**：
  - `Work Modes: Toggle Sidebar Panel` — 开关右侧边栏面板
  - `Work Modes: Show Active Takeovers` — 列出当前全部移交工作区摘要
  - `Work Modes: Sync Bundled /work Skill` — 按 `skillSyncTargets` 同步全局 `/work` 技能

---

## 四、4 种模式端到端使用示例

### 示例 1：`quick` 快捷直办（非代码仓任务）

```text
/work quick "调研主流开源向量数据库并输出技术选型对比表"
```

- **执行流**：Bot 直接在自身工作区完成资料调研与对比表撰写，无需创建任何 Git worktree，也不污染项目仓库目录。

### 示例 2：`op` 操作员模式（项目会话纯传话筒 → 项目树下开发）

在任意项目 Agent 会话中输入：

```text
/work op "为登录接口增加限流中间件"
```

- **执行流**：
  1. 项目会话自动采集当前 `repoId`、`worktreeId`、`branch`、`base_sha`，通过临时 `--body-file` 打包 `handoff` 发给目标 Bot，随后仅输出一行：`已按 op 转交给 <bot>，后续请在 <bot> 会话查看。` 并立即停止；
  2. 目标 Bot 收到后在 **项目主工作区下** 显式创建 `task/login-rate-limit`（严格指定 `--parent-worktree`，创建后立即执行 `orca worktree ps --json` 校验 `parent.selector` 等于项目主工作区、绝不误挂到 Bot `folder:<uuid>`，若误挂则立即 `orca worktree set` 纠偏）；
  3. 开发与验证全程在项目侧栏树下完成，代码归属清晰。

### 示例 3：`take` 移交模式 + 一键归还（支持新建或接管已有分支）

新建独立任务分支并暂挂到 Bot 下：

```text
/work take demo-app "排查支付回调偶发超时并修复"
```

或者接管项目中已有的特性分支工作区：

```text
/work take demo-app "补充支付回调重试单测" --existing feat/pay
```

- **执行流**：
  1. 默认新建 `task/<slug>`（不动项目主分支）或将指定 `--existing` 工作区暂挂到 Bot 下，同时记录原父节点 `originParentWorktreeId`；
  2. 你可以在 Bot 侧栏直接查看代码文件与改动；
  3. 任务完成后，Bot 主动给出三选一（**归还到项目** / **保留在 Bot 下** / **合并并清理**）；你也可以随时在 **Work Modes → 移交** 页签点击 **归还到项目**，或在聊天中输入 `/work return` 一键恢复。

### 示例 4：`--multi` 多线开发对比择优（可叠加 `op` 或 `take`）

```text
/work take demo-app "重构搜索排序算法" --multi --agents claude,codex
```

- **执行流**：
  1. **锁定基线**：记录项目主分支的 `base_sha`，创建集成工作区 `task/search-ranking`；
  2. **同基线并行**：在 `task/search-ranking` 下基于同一 `base_sha` 分别创建 `ml/search-ranking/claude-1` 与 `ml/search-ranking/codex-1`，派发一字不差的同一份任务书与资源隔离要求；
  3. **结构化对比**：所有候选完成后，汇总 `git diff <base_sha>..branch --stat`、构建测试结果与风险评估，输出评分对照表；
  4. **择优合入与亮点吸收**：以 `git merge --no-ff` 合入优胜分支，必要时经你确认后 `cherry-pick` 另一候选的亮点模块（遇冲突立即 `git merge --abort` 并报告，绝不静默强合）；
  5. **复测与清理**：在 `task/search-ranking` 复跑完整测试，自动移除 `ml/*` 候选 worktree（保留 Git 分支便于回溯），最后由你决定归还项目、保留或合入主分支。

---

## 五、配置项说明（Settings）

在 Orca 插件设置中可配置以下 5 项参数：

| 设置键 | 标题 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `defaultBot` | Default Bot | `string` | `""` | 启动 `/work` 时默认选中的目标 Bot 名称或地址（例如 `chief`） |
| `defaultMultiAgents` | Default Multi-line Agents | `string` | `"claude,codex"` | 开启 `--multi` 时默认使用的逗号分隔 Orca Agent ID 列表 |
| `multiLineStrategy` | Multi-line Strategy | `enum` | `"temp-branch"` | 多线工作区策略：`temp-branch`（按任务创建临时候选分支，推荐）或 `pool`（复用长期缓冲池 `children_*`） |
| `autoRemoveCandidateWorktrees` | Auto-remove Candidate Worktrees | `boolean` | `true` | 将优胜方案合入 `task/<slug>` 后自动移除 `ml/*` 候选 worktree（Git 分支保留至最终清理） |
| `skillSyncTargets` | Skill Sync Targets | `string` | `"agents,claude"` | 默认技能同步目标（逗号分隔，支持 `agents`、`claude`、`all-global` 或 `bot:<folder>`） |

---

## 六、权限说明（6 Capabilities）

本插件遵循最小权限原则，仅申请以下 6 项能力：

| Capability | 用途 |
| --- | --- |
| `workspace:read` | 读取项目列表、工作区列表与当前焦点上下文，监听工作区创建/变更/移除事件以实时刷新移交计数 |
| `workspace:write` | 在移交列表中一键打开目标工作区，以及响应状态栏与命令面板切换右侧边栏 |
| `terminal:send` | 选择「注入 `/work` 到当前终端」时向聚焦终端发送命令 |
| `notifications:show` | 派发任务完成后发送桌面通知 |
| `storage:own` | 在插件私有存储中持久化移交工作区的原始父节点（`originParentWorktreeId`）与保留标记 |
| `settings:own` | 读取与保存插件自身的 5 项配置 |

---

## 七、常见问题（FAQ）

### 1. 为什么选中某些项目时无法开启 `take`（移交）或 `--multi`（多线）？
Orca 将项目分为 **Git 仓库（`git`）** 与 **普通文件夹（`folder`）**。普通文件夹不支持 `git worktree` 创建分支或 `--parent-worktree` 移交。面板与 `/work` 技能都会自动拦截此类操作，避免损坏工作目录；如需对普通文件夹协作，请使用 `Quick` 或 `Operator` 模式，或在确认后手动执行 `git init`。

### 2. 首次安装为什么会提示 `approval_required` 和指纹（`--approve ap1-...`）？
这是 Orca 的安全审批机制。`work-modes` 运行在 `trusted-worker` 模式，Orca 要求用户在审阅完整权限清单后，通过绑定当前文件与权限集合的指纹显式批准，防止未经授权的后台执行。

### 3. 如何只同步 `/work` 技能到某一个指定的 Bot，而不影响其他 Bot？
有两种方式：
- **界面操作**：打开 **Work Modes → 技能** 页签，找到对应 `~/.orca/bots/<botFolder>/skills/work` 行，直接点击该行右侧的 **同步** 按钮；
- **命令行操作**：执行 `node "<plugin-dir>/scripts/install-skill.mjs" --target bot:<botFolder>`。

### 4. 如何本地开发、校验与测试本插件？

```bash
orca plugin types . --json
orca plugin validate . --json
orca plugin test . --json
orca plugin check . --json
orca plugin inspect . --json
```

更多安装、跨平台目录定位与卸载细节，请参阅 [`INSTALL.md`](INSTALL.md)。
