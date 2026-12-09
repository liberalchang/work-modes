# Work Modes 安装与初始化指南（v0.1.3，含 AI Agent 自动安装协议）

本指南面向 **人类用户** 与 **AI Agent**（Orca / Claude Code / Codex / Antigravity），提供从安装插件、权限审批到同步内置 5 命令 `/work*` 技能套件（`work`、`work-op`、`work-take`、`work-multi`、`work-return`）的完整步骤。

> **为什么同步 5 个目录？** Orca 的 `/` 斜杠菜单按技能目录（`<skillsRoot>/<name>/SKILL.md`）显示顶层入口，不会自动补全子参数（如 `/work op`）。因此 `v0.1.3` 以 `skills/work/SKILL.md` 为唯一逻辑真源，附带 4 个薄包装快捷入口，让你键入 `/work` 即可直接补全 `/work`、`/work-op`、`/work-take`、`/work-multi`、`/work-return`。同步与卸载均严格限定在这 5 个目录内，**绝不触碰目标根目录下的其他技能**。

---

## 一、一句话让 Agent 自动安装（推荐）

将下面这段提示词直接复制发给任意 AI Agent，即可自动完成插件安装、权限确认与全局 `/work` 技能初始化：

```text
请帮我安装并初始化 Orca 插件 `liberalchang/work-modes` 及其内置的 `/work` 通用技能：
1. 按 https://raw.githubusercontent.com/liberalchang/work-modes/main/INSTALL.md 的协议执行；
2. 先运行 `orca plugin install liberalchang/work-modes --json` 获取权限清单，把权限清单和审批命令发我确认后再执行 `--approve`；
3. 插件批准安装后，定位本机插件目录里的 `scripts/install-skill.mjs`，将 `/work` 技能同步到全局目录（`--target all-global`），并询问我是否需要额外同步到指定 Bot；
4. 最后执行校验并告诉我安装结果和可用 `/work` 命令。
```

---

## 二、AI Agent 执行协议（完整步骤）

> **安全红线**：`work-modes` 使用 `trusted-worker` 执行模式。AI Agent **严禁**替用户私自执行 `--approve`，必须先展示完整权限清单与指纹并获得用户明确确认后再批准。

### Step 1：触发安装并获取权限清单与审批指纹

运行安装命令（不带 `--approve`）：

```bash
orca plugin install liberalchang/work-modes --json
```

Orca 会返回 `error.code = "approval_required"`，并在 `error.data` 中提供：
- `grants.execution`（`trusted-worker`）
- `grants.capabilities`（6 项最小权限：`workspace:read`、`workspace:write`、`terminal:send`、`notifications:show`、`storage:own`、`settings:own`）
- `grants.contributions`（1 个侧边栏面板、3 条命令、1 个状态栏项、3 个工作区事件监听）
- `approvalFingerprint`（例如 `ap1-...`）与可直接复制的 `command`

**此时暂停执行**，将权限摘要与精确的审批命令发给用户确认；用户确认后再运行：

```bash
orca plugin install liberalchang/work-modes --approve <fingerprint> --json
```

> 若从本地源码目录加载开发版，命令为 `orca plugin dev load <local-repo-path> --json`，同样需先确认指纹再追加 `--approve <fingerprint>`。

### Step 2：定位本机已安装的插件目录

安装成功后，按操作系统定位插件目录（若为本地 `dev load`，则直接使用本地仓库目录）：

| 操作系统 | 默认插件安装目录 |
| --- | --- |
| **Windows** | `%APPDATA%\orca\plugins\liberalchang.work-modes` |
| **macOS** | `~/Library/Application Support/orca/plugins/liberalchang.work-modes` |
| **Linux** | `${XDG_CONFIG_HOME:-~/.config}/orca/plugins/liberalchang.work-modes` |

确认目录中存在 `scripts/install-skill.mjs` 以及 `skills/` 下的 5 个技能目录（`work`、`work-op`、`work-take`、`work-multi`、`work-return`）。

### Step 3：同步内置 5 个 `/work*` 快捷技能并校验

使用插件自带的零依赖 Node.js ESM 脚本同步 5 个技能目录到全局技能根目录（`~/.agents/skills` 与 `~/.claude/skills`；仅操作受管的 5 个 `work*` 目录，同级其他技能保持原样）：

```bash
# 1. 同步到全局 Agent 技能根目录（默认不修改任何 Bot 目录，也不修改同级其他技能）
node "<plugin-dir>/scripts/install-skill.mjs" --target all-global --json

# 2. （可选）询问用户是否需要同步到指定 Bot 技能目录；确认后再执行：
node "<plugin-dir>/scripts/install-skill.mjs" --target bot:<botFolder> --json
# 也可逗号分隔多个 Bot，或显式传入 --all-bots：
# node "<plugin-dir>/scripts/install-skill.mjs" --target bot:<botA>,bot:<botB> --json
# node "<plugin-dir>/scripts/install-skill.mjs" --all-bots --json

# 3. 校验 5 技能联合 SHA-256 同步状态（预期 status 均为 "installed"）
node "<plugin-dir>/scripts/install-skill.mjs" --target all-global --check --json

# 4. 校验插件在 Orca 中正常运行
orca plugin list --json
```

完成后向用户汇报：
1. 插件状态（版本号 `0.1.3`、是否 `running`）；
2. 已同步的 5 技能根目录及联合 SHA-256 校验结果；
3. 常用入口命令（`/work`、`/work-op`、`/work-take`、`/work-multi`、`/work-return`、`/work status`）。

---

## 三、装完插件后的界面一键初始化（无需终端命令）

如果你是手动安装插件、没有通过命令行同步技能，打开 Orca 右侧边栏的 **Work Modes** 面板即可看到顶部的 **首次使用初始化** 横幅：

- **一键初始化（同步全局 5 技能）**：将内置 5 个 `/work*` 技能目录安全同步到插件设置 `skillSyncTargets` 指定的全局根目录（默认 `~/.agents/skills`、`~/.claude/skills`），不影响同级其他技能，完成后横幅自动隐藏；
- **全部同步（含 Bot）**：一次同步全部全局根目录以及所有已发现的 Orca Bot 技能根目录（`~/.orca/bots/*/skills`）；
- **稍后**：暂时收起横幅，后续随时可在 **技能** 页签或命令面板（`Work Modes: Sync Bundled /work Skill`）中触发同步。

当插件升级（例如从旧版单目录 `v0.1.2` 升级到 `v0.1.3` 5 技能套件）或包含新版技能时，顶部横幅会自动切换为 **检测到内置 `/work*` 技能套件有更新** 提示，支持一键增量更新并自动清理这 5 个受管目录内的过期文件（同级其他技能目录不受影响）。

---

## 四、卸载与回滚

如需完全移除已同步的 5 个 `/work*` 技能目录与插件，请按顺序执行（建议先卸载技能再卸载插件，以便直接调用插件目录内的卸载脚本）：

```bash
# 1. 安全卸载全局 5 个 work* 技能目录（仅删除 work / work-op / work-take / work-multi / work-return，绝不影响同级其他技能或根目录本身）
node "<plugin-dir>/scripts/install-skill.mjs" --target all-global --uninstall --json

# 如曾单独同步过 Bot 目录，可按需一并移除：
# node "<plugin-dir>/scripts/install-skill.mjs" --target bot:<botFolder> --uninstall --json

# 2. 卸载 Orca 插件
orca plugin uninstall liberalchang.work-modes
```

> 卸载插件或技能不会删除你的 Git 仓库、分支或已有工作区。如仍有挂在 Bot 下的移交工作区，建议在卸载前先在 **移交** 页签点击 **归还到项目** 或执行 `/work return`。
