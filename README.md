# Work Modes — Orca 插件与通用 `/work` 技能

**Work Modes** 是一个统一的 Orca 工作模式触发与管理方案，包含：

1. **Orca 侧边栏插件**（`Work Modes`）：可视化启动 4 种工作模式、实时预览 `/work` 命令、管理挂在 Bot 下的移交工作区并一键归还、以及一键同步内置 `/work` 技能。
2. **通用 `/work` 技能**（`skills/work/`）：零硬编码、适用于任意 Bot 与任意 Git / Folder 项目，支持**项目会话纯传话筒**与**Bot 会话直接编排**双入口。
3. **跨平台技能同步脚本**（`scripts/install-skill.mjs`）：零依赖 Node.js ESM 脚本，支持同步、校验（SHA-256）与卸载。

---

## 一、统一工作模式矩阵（3 归属模式 × 2 执行模式）

| 模式 | 命令 | 工作区归属 | 适用场景 |
| --- | --- | --- | --- |
| **快捷直办 (Quick)** | `/work quick <任务>` | Bot 自身工作区 | 文档、调研、会议纪要、分析等非代码仓库任务（严禁把代码仓放进 Bot 目录） |
| **操作员 (Operator)** | `/work op [项目] <需求>` | 项目侧栏树（父节点为项目主工作区） | Bot 统筹编排，代码留在项目侧栏 |
| **移交 (Takeover)** | `/work take [项目] <需求>` | 暂挂 Bot 侧栏树下，完成后可一键归还 | 希望在 Bot 侧栏直接查看任务代码文件；默认新建 `task/<slug>` 不动项目主分支 |
| **多线开发 (`--multi`)** | 追加 `--multi [--agents a,b] [--pool]` | 可叠加到 `op` 或 `take` | 多个 Agent 基于同一 `base_sha` 平行实现、对比 diff 与测试、择优合并到 `task/<slug>` |

### 归还与状态命令

```text
/work return [工作区]   # 归还移交工作区到原项目父节点（并级联清理 Bot 下的残留候选子工作区）
/work status            # 查看当前进行中的移交工作区与多线任务状态
```

---

## 二、快速使用

### 1. 在 Orca 中安装或加载插件

> 注意：插件使用 `trusted-worker` 模式，首次安装或加载时 Orca 会展示完整权限清单与审批指纹，需由本人确认后授权。

```bash
# 从 GitHub 安装发布版
orca plugin install liberalchang/work-modes
```

本地开发加载与校验：

```bash
# 查看插件贡献点、所需权限和校验结果
orca plugin validate /path/to/work-modes --json
orca plugin inspect /path/to/work-modes --json

# 首次加载（会打印权限清单与 --approve <fingerprint> 命令，确认后再执行）
orca plugin dev load /path/to/work-modes
```

加载后：
- 右侧边栏会出现 **Work Modes** 面板（图标 `layers`），包含 **启动** / **移交** / **技能** 三个标签页。
- 底部状态栏显示 `Work Modes`（存在未归还移交工作区时显示 `Work Modes · N 移交中`），点击可快速开关右侧边栏。
- 命令面板提供：
  - `Work Modes: Toggle Sidebar Panel`
  - `Work Modes: Show Active Takeovers`
  - `Work Modes: Sync Bundled /work Skill`

### 2. 同步通用 `/work` 技能

在插件的 **技能** 标签页中，面板会展示全局技能目录与已发现 Bot 目录的同步状态，并提供严格分层的作用域操作：

- **同步全局目标**（默认操作，也是命令面板 `Work Modes: Sync Bundled /work Skill` 的行为）：仅同步插件设置 `skillSyncTargets` 指定的目标（默认 `agents,claude`），**不会静默写入** `~/.orca/bots/*`。
- **同步全部（含 Bot）**：显式同步全部全局目录与已发现的 Bot 技能目录（`all-global` + `all-bots`）。
- **单行「同步」按钮**：在任意状态为「未安装」或「待更新」的目标行旁点击，仅同步该单个目标（例如单独同步某个 `bot:<botFolder>`）。

也可以使用零依赖命令行脚本手动同步：

```bash
# 检查同步状态（不修改文件，输出 JSON 与 SHA-256 哈希）
node scripts/install-skill.mjs --target all-global --check

# 同步到 ~/.agents/skills/work 与 ~/.claude/skills/work
node scripts/install-skill.mjs --target all-global

# 同步到指定 Bot 技能目录（~/.orca/bots/<botFolder>/skills/work）
node scripts/install-skill.mjs --target bot:<botFolder>

# 预览计划操作（dry-run）或卸载
node scripts/install-skill.mjs --target all-global --dry-run
node scripts/install-skill.mjs --target all-global --uninstall
```

---

## 三、开发与验证

```bash
orca plugin types . --json
orca plugin validate . --json
orca plugin test . --json
orca plugin check . --json
orca plugin inspect . --json
```

---

## 四、权限说明（Capabilities）

| Capability | 用途 |
| --- | --- |
| `workspace:read` | 读取项目列表、工作区列表、当前焦点上下文，并监听工作区变更事件刷新状态栏 |
| `workspace:write` | 在移交列表中一键打开目标工作区，以及切换右侧边栏面板 |
| `terminal:send` | 选择「注入 `/work` 到当前终端」时向聚焦终端发送命令 |
| `notifications:show` | 派发任务后发送桌面通知 |
| `storage:own` | 持久化移交工作区的原始父节点（`originParentWorktreeId`）与保留状态 |
| `settings:own` | 读取插件设置（默认 Bot、默认多线 Agent、多线策略、自动清理候选工作区、技能同步目标） |
