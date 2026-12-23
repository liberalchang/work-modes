# Work Modes — Orca 四大工作模式插件与通用 `/work` 技能

![Work Modes Cover](assets/cover.png)

[![Version](https://img.shields.io/badge/version-v0.1.7-6366f1?style=flat-square)](orca-plugin.json)
[![License: MIT](https://img.shields.io/badge/license-MIT-34d399?style=flat-square)](LICENSE)
[![Install Guide](https://img.shields.io/badge/guide-INSTALL.md-38bdf8?style=flat-square)](INSTALL.md)
[![Bundled Skills](https://img.shields.io/badge/skills-5%20%2Fwork*%20commands-a78bfa?style=flat-square)](skills/work/SKILL.md)

**Work Modes** 将 Orca 的多工作区与多 Agent 协作收束为一套直观的 **3 归属模式 × 2 执行模式** 体系，由三部分组成：

1. **Orca 侧边栏插件（`Work Modes`）**：可视化切换工作模式、实时预览 `/work` 命令、集中追踪暂挂在 Bot 下的移交工作区并一键归还，同时提供首次使用一键初始化横幅与分层技能同步。
2. **内置 5 命令 `/work*` 快捷技能套件（`skills/work/` + 4 个薄包装快捷子技能）**：零硬编码、通用于任意 Bot 与任意 Git / Folder 项目，支持 **项目会话本地协调**（`/work-op`、`/work-multi` 不写 `@Bot` 或带 `--local` 直接由当前会话协调）、**项目侧预建树 + `@Bot` 远程编排** 以及 **Bot 移交托管**。输入 `/work` 即可在 Orca `/` 菜单中同时补全全部 5 个命令：
   - `/work` — 统一总入口与快捷直办（[`skills/work/SKILL.md`](skills/work/SKILL.md)）
   - `/work-op` — 操作员模式快捷入口（[`skills/work-op/SKILL.md`](skills/work-op/SKILL.md)）
   - `/work-take` — 移交模式快捷入口（[`skills/work-take/SKILL.md`](skills/work-take/SKILL.md)）
   - `/work-multi` — 多线对比开发快捷入口（[`skills/work-multi/SKILL.md`](skills/work-multi/SKILL.md)）
   - `/work-return` — 归还移交工作区快捷入口（[`skills/work-return/SKILL.md`](skills/work-return/SKILL.md)）
3. **跨平台零依赖多技能同步脚本（[`scripts/install-skill.mjs`](scripts/install-skill.mjs)）**：基于 Node.js 原生模块实现 5 目录联合 SHA-256 哈希校验、原子更新、过期文件清理与安全卸载（仅管理这 5 个目录，绝不触碰同级其他技能）。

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
- 顶部会自动弹出 **首次使用初始化：同步内置 `/work*` 技能套件** 横幅；
- 点击 **一键初始化（同步全局 5 技能）** 即可将 `work`、`work-op`、`work-take`、`work-multi`、`work-return` 共 5 个技能目录安全同步到 `~/.agents/skills` 与 `~/.claude/skills` 根目录（或点击 **全部同步（含 Bot）** 一并同步到所有 Bot），**绝不影响同级其他技能目录**；
- 同步完成后横幅自动隐藏，任意项目或 Bot 会话中输入 `/work` 即可看到全部 5 个顶层斜杠命令。

### 为什么提供 5 个独立 `/work*` 命令，以及为什么需要分层同步？

1. **为什么拆成 5 个独立入口**：在 Orca 的 `/` 斜杠命令选择器中，每个技能目录 `<skillsRoot>/<name>/SKILL.md` 对应一个顶层 `/<name>` 条目，子参数（如 `/work op`）不会在下拉菜单中自动补全。因此 `v0.1.3` 以 `skills/work/SKILL.md` 为唯一逻辑真源，附带 4 个薄包装快捷子技能（`work-op`、`work-take`、`work-multi`、`work-return`），让你在聊天框键入 `/work` 即可一键选出对应模式，无需死记参数名。
2. **为什么需要分层同步**：在 Orca 当前的 `manifestVersion: 2` 插件规范中，`contributes.skills` 属于官方预留字段，插件安装器尚不会自动将插件包内的技能目录注入用户的全局 Agent 目录（`~/.agents/skills/`、`~/.claude/skills/`）或各个 Bot 独立目录（`~/.orca/bots/*/skills/`）。

因此 **Work Modes** 将这 5 个技能完整打包在插件的 `skills/` 目录中，并通过 **首次使用初始化横幅 + 技能页签分层同步 + `scripts/install-skill.mjs`** 实现安全管理：
- **严格隔离边界**：同步、哈希校验与 `--uninstall` 卸载均只操作目标根目录下的 `work`、`work-op`、`work-take`、`work-multi`、`work-return` 这 5 个受管目录，**绝不扫描、修改或删除同级其他技能**，也绝不删除根目录本身；
- **默认不触碰 Bot**：默认仅同步你配置的全局目标（`agents,claude`），**绝不静默篡改**各个 Bot 的私有技能目录；
- **旧版自动识别升级**：若本机此前仅安装了旧版（`v0.1.2`）单一 `work/` 目录，系统会自动标记为 `待更新（outdated）`，一键即可补齐全部 5 个快捷命令。

---

## 二、核心模式与架构图示

### 3 归属模式 × 2 执行模式矩阵

| 模式 | 快捷命令（`/` 菜单直选） | 完整等价命令 | 工作区归属 | 适用场景 |
| --- | --- | --- | --- | --- |
| **快捷直办 (`quick`)** | `/work quick <任务>`（或 `/work` 向导） | `/work quick <任务>` | Bot 自身工作区 | 文档撰写、调研分析、会议纪要等非代码仓任务（严禁将代码仓放入 Bot 目录） |
| **操作员 (`op`)** | `/work-op [@Bot] [项目] <需求> [--local]` | `/work op [@Bot] [项目] <需求> [--local]` | 项目侧栏树（项目/插件侧创建，`botOwner: null`） | 项目会话内不写 `@Bot`（或带 `--local`）由当前会话直接协调；写 `@Bot` 则预建树后交该 Bot 远程编排 |
| **移交 (`take`)** | `/work-take [@Bot] [项目] <需求>` | `/work take [@Bot] [项目] <需求>` | 暂挂 Bot 侧栏树下，记录 `originParentWorktreeId` | 希望在 Bot 侧栏直接查看代码文件；默认新建 `task/<slug>` 不动项目主分支，完成后支持一键归还 |
| **多线开发 (`--multi`)** | `/work-multi [@Bot] [项目] <需求> [--agents a,b]` | `/work op\|take [@Bot] [项目] <需求> --multi [--agents a,b] [--pool] [--local]` | 可叠加到 `op`（默认，项目会话内不写 `@Bot` 直接本地协调）或 `take` | 多个 Agent 基于同一 `base_sha` 平行实现，对比 `git diff` 与测试结果后择优合入 `task/<slug>` |
| **归还工作区 (`return`)** | `/work-return [工作区]` | `/work return [工作区]` | 恢复原项目父节点 | 将 Bot 下移交工作区及关联 `ml/*` 候选子工作区安全迁回原项目（不删除文件或分支） |

辅助状态查看命令：

```text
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

- **首次使用初始化横幅**：自动比对插件内置 5 个 `/work*` 技能与全局目标根目录的联合 SHA-256 哈希。未安装时显示 **首次使用初始化：同步内置 `/work*` 技能套件**，旧版单目录或有更新时显示 **检测到内置 `/work*` 技能套件有更新**；支持 **一键初始化（同步全局 5 技能）**、**全部同步（含 Bot）** 与 **稍后**。
- **工作模式与项目选择**：支持 `Quick` / `Operator` / `Takeover` 切换，自动选中当前聚焦的工作区所属项目；当焦点位于 **Bot 视图**（Bot Home 目录或 Bot 移交工作区）时，面板会自动禁用 **操作员 (`op`)** 选项并平滑切换至 **移交 (`take`)**（因 Orca 对 Bot 会话内 `orca worktree create` 创建的工作树固定附加 `botOwner: { how: "created" }`，请切换至项目工作区再启动 `op`，或改用 `移交 / 快捷直办`）；若选中普通文件夹（`Folder`）项目，自动提示并阻止不合法的 `take` 或 `--multi` 操作。
- **多线开发与派发方式**：打开 `--multi` 后，在「多线 Agent 列表」下方提供自动发现的**可点击已安装 Agent 按钮（chips）**，点击即可一键勾选/取消组合，同时保留文本框自由编辑顺序或重复项（如 `claude,claude,codex`）及长期缓冲池 `--pool`；支持以结构化 `handoff` 派发给目标 Bot，或直接把 `/work` 命令注入当前聚焦终端。
- **移交目标三选项**：在 `Takeover` 模式下支持在下拉框中自由选择三种移交目标：
  1. **新建 `task/<slug>` 任务工作区（推荐）**：项目主入口留在项目区；
  2. **移交项目主工作区（`--master`）**：整棵项目暂移入 Bot 下，附带干净工作树提醒，完成后可一键归还为项目顶级工作区（`--no-parent`）；
  3. **接管已有工作区（`--existing`）**：接管项目下已存在的非主分支工作区。
- **实时命令预览**：所有表单选项实时拼装为标准 `/work` 命令，点击 **启动工作模式** 即刻执行并推送桌面通知。

### 2. 移交管理与技能同步页签

![移交与技能页签](assets/screenshots/02-takeovers-and-skill.png)

- **移交（Takeovers）页签**：
  - 自动发现所有挂在任意 Bot 下（包括直接挂在 Bot Home 下，以及父节点已指回项目但仍带有 `botOwner` 归属的根工作树，同时遵循树根规则不重复计数嵌套的 `ml/<slug>/*` 候选子工作树）的 Git 工作区，并结合插件持久化的 `originParentWorktreeId` 区分 **活跃移交工作区** 与 **历史 / 休眠工作树**（关联 PR 已合并/关闭，或已在侧栏休眠且非活跃），顶部徽章与底部状态栏仅统计活跃移交数量，避免历史工作树干扰；
  - **活跃移交卡片** 展示所属项目、分支、负责 Bot、状态徽章（`主工作区`、`待归还` / `Bot 创建锁定` / `已保留`、`已记录` / `自动发现`）与原归属父节点，提供 **归还到项目**（支持通过 `parent.selector` 回退准确级联迁移该任务下残留的 `ml/<slug>/*` 候选子工作区，绝不误伤兄弟任务；归还后自动复查 `orca worktree ps`，若因 Bot 创建仍保留 `botOwner`，如实以 warning 提示在左侧边栏右键 **「父级与子级 → 移至项目」** 完成脱离或合入后删除工作树）、**打开** 与 **保留在 Bot 下**；
  - **历史 / 休眠工作树折叠区（Collapsible）**：默认收起展示历史工作树数量与原因（如 `PR #12 已合并`、`侧栏已休眠 / 非活跃`），支持单行 **归还** 或 **一键全部归还到项目**（批量归还时优先恢复主工作区再恢复子工作区，仅恢复项目归属，**绝不删除任何本地文件或分支**）。
- **技能（Skill）页签**：
  - 列出所有全局技能根目录（`~/.agents/skills (work* 5 技能)`、`~/.claude/skills (work* 5 技能)`）与已发现的 Bot 技能根目录，实时展示受管 5 技能的文件数与状态（`已同步` / `待更新` / `未安装`）；
  - **同步全局目标** 严格遵循 `skillSyncTargets` 配置；**同步全部（含 Bot）** 显式覆盖所有目标；每个非已同步行均带独立 **同步** 按钮，底部附完整 5 命令 `/work*` 快捷速查。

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

### 示例 2：`op` 操作员模式（当前会话直接协调 / 或 `@Bot` 远程调度，执行会话均留在项目下）

在任意项目 Agent 会话中输入：

```text
# 方式 A：不写 @Bot（或带 --local）→ 当前项目会话直接作为协调者（无需 Bot 中转）
/work-op "为登录接口增加限流中间件"
/work-multi "重构标定保存流程" --agents claude,codex

# 方式 B：显式指定 @Bot → 项目侧预建工作树后交由该 Bot 统筹调度
/work-op @长官 "为登录接口增加限流中间件"
```

- **执行流**：
  1. **不写 `@Bot`（当前会话本地协调，默认）**：当前项目会话锁定 `base_sha`，直接创建或复用项目主工作区下的 `task/<slug>`（`--multi` 时一并创建 `ml/<slug>/*` 候选工作树，`botOwner: null`），亲自执行 `orca orchestration worker-start --worktree <selector>` 派发 worker，并在当前项目会话里完成验收、对比择优与合并，全程保留上下文且无需经过 Bot；
  2. **显式写 `@Bot`（Bot 远程统筹）**：当前项目会话（或 Work Modes 插件后台 Worker）先在项目主工作区下预建 `task/<slug>`（及 `--multi` 候选工作树）并确认 `botOwner: null`，随后通过临时 `--body-file` 将包含 `Pre-created task worktree` 的 `handoff` 发给目标 Bot 并一行回复停止；
  3. **Bot 仅编排不建树**：目标 Bot 收到后**禁止调用 `orca worktree create` 或 `worker-start --worktree new-child`**，直接对预建好的项目工作树执行 `orca orchestration worker-start --worktree <selector>`（省略 `--repo`），因此代码工作树与实际干活的 worker 会话始终留在项目侧栏树下。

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

### 3. 如何只同步 5 个 `/work*` 技能到某一个指定的 Bot，而不影响其他 Bot 或同级技能？
有两种方式（均仅同步 `work`、`work-op`、`work-take`、`work-multi`、`work-return` 5 个受管目录，绝不改动同级其他技能）：
- **界面操作**：打开 **Work Modes → 技能** 页签，找到对应 `~/.orca/bots/<botFolder>/skills (work* 5 技能)` 行，直接点击该行右侧的 **同步** 按钮；
- **命令行操作**：执行 `node "<plugin-dir>/scripts/install-skill.mjs" --target bot:<botFolder>`。

### 4. 为什么在 Bot 视图下操作员模式（`op`）会自动禁用，以及 `op` 为什么要在项目侧/插件侧预建工作树？
这是 Orca 的底层 `botOwner` 边界：任何在 **Bot 会话中** 通过 `orca worktree create` 新建的工作树都会携带 `botOwner: { how: "created" }`，且侧边栏按 `botOwner` 优先于 `parentWorktreeId` 归属显示，CLI 的 `orca worktree set --parent-worktree` 也不会剥离该标记。因此：
- **`op` 模式采用「项目/插件侧预建 + Bot 只调度」**：从项目会话调用 `/work-op` 或从 Work Modes 面板发起 `op` 时，会先在非 Bot 上下文中创建 `task/<slug>`（`botOwner: null`），再把现成选择器交给 Bot 用 `worker-start --worktree <selector>` 拉起执行会话，确保工作树与执行会话都留在项目侧栏树下；
- **在 Bot 视图中**，面板仍会自动禁用 `操作员 (op)` 并切换到 `移交 (take)`，防止在 Bot 会话内误建带 `botOwner` 的工作树；
- 对已由 Bot 创建的 `take` 工作树执行 `/work-return` 或点击 **归还到项目** 时，插件会先恢复项目父节点关系并复查状态，若仍存在 `botOwner` 则标注 `Bot 创建锁定` 并提示在左侧边栏右键 **「父级与子级 → 移至项目」** 完成最终脱离（或在合入后直接删除该工作树）。

### 5. 如何本地开发、校验与测试本插件？

```bash
orca plugin types . --json
orca plugin validate . --json
orca plugin test . --json
orca plugin check . --json
orca plugin inspect . --json
```

更多安装、跨平台目录定位与卸载细节，请参阅 [`INSTALL.md`](INSTALL.md)。
