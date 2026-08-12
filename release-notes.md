# Agent Console v0.5.10

## 简体中文

- Agent 卡片标题和左侧目录树现在显示 provider Logo：Codex 使用 OpenAI/ChatGPT 标识，Claude 使用 Anthropic/Claude 标识，Antigravity 使用 Google Gemini 标识；普通本地进程使用中性的终端标识。卡片 Logo 为 28px，目录树 Logo 为 12px，并为 VS Code 深色、浅色和纯黑白主题分别适配颜色。
- 修复正在运行的 Antigravity/Codex CLI 经常无法聚焦的问题。窗口识别现在优先从 stdin 获取真实交互 PTY，再检查 stdout、stderr 和内核控制 TTY；这覆盖了 Antigravity 把 stdout/stderr 重定向到日志文件的实际运行方式。已识别窗口会缓存精确窗口 ID，CLI 快速重写标题时也会重复建立唯一身份，避免偶发竞态。
- 新增 Claude Code CLI（`claude`）与 Antigravity CLI（`agy`）支持。两者和 Codex 一样可从普通终端或 tmux 中自动发现、多选导入 Project、恢复工作区并聚焦准确窗口；Antigravity 桌面端、渲染器和 language server 不会被误当成 CLI。
- 三类 AI CLI 现在共用固定尺寸的精简卡片，显示 Project、名称、创建时间、运行文件夹、首条/最近用户命令、最近完成回复、备注、目标、实时状态与聚焦按钮。
- 新增 provider-aware 本机会话读取：Codex 继续读取准确 rollout 与 `/goal`；Claude 读取其 `~/.claude/projects` JSONL（并支持 `CLAUDE_CONFIG_DIR`）；Antigravity 通过当前 `agy` 进程持有的 presence lock 精确关联 conversation transcript 与生命周期状态。
- 发现面板分别显示 Codex、Claude 与 Antigravity 数量，并用真实会话中的用户命令补充中英文关键词。自动发现只收录带交互 TTY 的 CLI 主进程，不收录无窗口的后台辅助进程。
- Claude 或 Antigravity 没有兼容的实时 `/goal` 来源时仍可手动填写目标；Codex 的实时 `/goal` 继续优先于手动目标。所有导入 Agent 默认包含在工作区恢复中。
- 本地 Core 协议升级到 v6，以共享 provider-neutral AI session 数据；升级保留现有大类、Project、Agent、备注、目标、主题、tmux Session 与运行进程。

## English

- Agent card titles and sidebar tree rows now show provider logos: OpenAI/ChatGPT for Codex, Anthropic/Claude for Claude, Google Gemini for Antigravity, and a neutral terminal mark for other local processes. Card logos use a 28px treatment, tree logos use a compact 12px treatment, and VS Code Dark, VS Code Light, and Pure Monochrome each receive suitable color handling.
- Fixed frequent focus failures for live Antigravity and Codex CLIs. Window discovery now resolves the interactive PTY from stdin first, then stdout, stderr, and the kernel controlling TTY. This covers Antigravity's real stdout/stderr log redirection. Exact window IDs are cached, and the unique identity is retried when a CLI rapidly rewrites its title.
- Added Claude Code CLI (`claude`) and Antigravity CLI (`agy`). Like Codex, both can be discovered in direct terminals or tmux, bulk-imported into a Project, restored with the workspace, and focused through the exact terminal window. Antigravity desktop renderer and language-server processes are excluded.
- All three AI CLIs now use the same fixed-size compact card with Project, name, creation time, working folder, first/latest user command, latest completed response, note, goal, live status, and Focus.
- Added provider-aware local session readers: Codex keeps exact rollout and `/goal` support; Claude reads its `~/.claude/projects` JSONL data (including `CLAUDE_CONFIG_DIR`); Antigravity associates the exact conversation transcript and lifecycle through the presence lock held by the active `agy` process.
- Discovery now shows separate Codex, Claude, and Antigravity totals and supplements Chinese/English keywords with real user commands. Only interactive CLI main processes are auto-discovered, excluding headless helpers without a terminal window.
- Claude and Antigravity retain the editable manual Goal when no compatible live `/goal` source exists; a live Codex `/goal` still takes priority. Imported Agents remain opted into workspace restore by default.
- Upgraded the private local Core protocol to v6 for provider-neutral AI session data. Existing Categories, Projects, Agents, notes, goals, themes, tmux sessions, and running processes are preserved.
