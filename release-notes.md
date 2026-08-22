# Agent Console Mobile v0.2.0（Desktop/Core v0.6.13）

## 中文

- 手机端“历史”不再向终端模拟 Ctrl+T，而是打开独立的 provider 会话历史页。Codex、Claude 与 Antigravity 的本机记录按反向字节游标分页；Core 每次最多读取 512 KiB、每页最多返回 20 条、单条最多显示 4000 字符，巨大的 JSONL 工具记录也会跳过并继续向前，不会一次载入整份文件或干扰当前 CLI。
- 历史页从最新消息开始，可逐次“加载更早记录”，并保持阅读锚点；手机内存中最多保留 120 条可见消息，正文支持 Android 原生长按选择与复制。Agent 离线但仍有经过验证的会话 ID 时也可从卡片进入历史。
- 修复手机发送命令频繁出现 `Remote action cannot be applied to the current task state`：交互式 CLI 完成一轮或发生状态刷新后继续沿用同一活动任务，发送前手机刷新当前绑定，Core 允许仅状态版本发生漂移的消息请求，同时在执行前由适配器重新核验真实进程身份。
- 修复 tmux 消息显示“已发送”却偶尔停留在输入区的问题：文本现在通过临时 tmux buffer 以 bracketed-paste 原子粘贴，再向同一已验证 pane 发送 Enter；不会把内容放进 shell 命令行。
- Desktop/Core 升级到 0.6.13，Android 升级到 0.2.0；本次必须同时更新 Mint deb 与 APK，旧 Core 没有分页历史接口。

## English

- Mobile History no longer simulates Ctrl+T. It opens a separate provider transcript screen backed by reverse byte-cursor pagination for Codex, Claude, and Antigravity. Core scans at most 512 KiB per request, returns at most 20 entries, truncates one displayed entry at 4000 characters, and progresses safely across gigantic JSONL tool records without loading a complete transcript or operating the live CLI.
- The history screen starts at the newest messages, loads older pages on demand while preserving the reading anchor, retains at most 120 visible entries in memory, and supports native Android text selection/copy. Offline Agents can open history when Core retains a verified provider session binding.
- Fixed frequent `Remote action cannot be applied to the current task state` failures. A completed turn no longer retires a still-running interactive CLI task; mobile refreshes its binding immediately before sending, and Core permits status-only version drift only while the terminal adapter revalidates the exact live process before the effect.
- Fixed tmux input occasionally appearing sent but remaining unsubmitted. Text is loaded through a temporary tmux buffer, delivered as one bracketed-paste event, and followed by Enter in the same verified pane without invoking a shell.
- Desktop/Core is now 0.6.13 and Android is 0.2.0. Both the Mint deb and APK must be updated because older Core builds do not provide the paged history endpoint.

# Agent Console Mobile v0.1.9（Desktop/Core v0.6.12）

## 中文

- 手机端工作站目录中的每个 Agent 现在直接显示彩色状态：运行中、需要处理、异常、已完成或离线，无需先打开卡片判断。
- 修复实时详情页在触摸、滚动、横向滑动或长按后自动向上跳的问题。终端文字获得焦点或移动选择手柄时，不再驱动外层页面滚动；用户离开底部后会保持自己的阅读位置，回到底部才继续跟随新输出。
- 实时画面只在内容实际变化时替换文字；长按选择期间会暂存新帧而不改写 TextView，Android 的复制菜单、选择起点与终点不会再被 1.25 秒轮询反复清除。结束选择后自动应用最新画面。
- Android 升级到 0.1.9；本次不修改桌面/Core 协议，现有 0.6.12 Mint 端无需重新安装。

## English

- Every Agent in the mobile workstation drawer now has a colored live status label: running, attention required, error, completed, or offline.
- Fixed terminal details jumping upward after taps, vertical/horizontal gestures, or long presses. Descendant focus and selection handles can no longer auto-scroll the outer transcript; a manual reading position is retained until the user returns to the bottom.
- Terminal text is replaced only when the frame actually changes. Live frames are deferred while Android selection mode is active, preserving Copy and both selection handles, then the newest frame is applied after selection ends.
- Android is now 0.1.9. Desktop/Core and the remote protocol remain at 0.6.12, so the Mint package does not need to be reinstalled for this update.

# Agent Console v0.6.12

## 中文

- Codex、Claude 与 Antigravity 的 AI Agent 卡片新增 provider 专用会话标识：分别显示 Codex UUID、Claude session ID 与 Antigravity conversation ID。运行时显示当前精确标识，CLI 离线后继续显示 Mint 私有恢复账本中最后保存的精确标识。
- AI Agent 卡片新增 PID。显示值只来自本次进程扫描确认的真实 AI CLI，不会把配置中可能已经过期的 PID 或 tmux 中残留的空 shell PID 当成当前进程；进程不存在时显示为空/未识别。
- 桌面四列固定卡片仍保持原尺寸，会话 ID 使用紧凑等宽布局完整显示；VS Code 深色、浅色和黑白主题下均通过四列、窄屏重排与零溢出视觉检查。
- 经用户明确选择，Android 卡片也显示 PID 与完整会话 ID，并可长按选择会话 ID。两个字段是只读显示信息，只有已经配对且拥有该 Agent“查看”权限的设备可通过签名 HTTPS DTO 获取；不会写入 Supabase、远程任务账本或公网日志。
- Android 升级到 0.1.8；桌面/Core 升级到 0.6.12。新版 Android 对旧 Core 保持兼容，只会把缺失字段显示为未识别。

## English

- AI Agent cards now show provider-specific identifiers: Codex UUID, Claude session ID, or Antigravity conversation ID. A live exact identifier takes precedence, with the last private recovery binding shown while offline.
- AI cards now show only a PID proven by the current process scan. A stale configured PID or an empty tmux shell PID is never presented as the running AI CLI.
- The fixed four-column desktop cards retain their dimensions and render complete identifiers in a compact monospace layout; dark, light, monochrome, and narrow reflow visual checks pass without overflow.
- Android cards also show the PID and selectable full session ID. These read-only fields are returned only to a paired, signed device with per-Agent View permission and are not persisted to Supabase, the remote task ledger, or public logs.
- Android is now 0.1.8 and desktop/Core is now 0.6.12. The Android parser remains compatible with an older Core and treats absent fields as unknown.

# Agent Console v0.6.11

## 中文

- 修复部分 tmux Agent 的手机卡片缺少创建时间、运行文件夹、第一条/最近一条用户命令和最近完成回复的问题。原先扫描器可能跳过 pane 的真实 AI CLI 根进程，误选它启动的 MCP 或 Node 辅助子进程；现在 Codex、Claude 与 Antigravity 根进程始终优先，卡片读取对应的真实会话。
- Codex 会从精确 `resume` 参数、已打开的根 rollout 和本机 thread 索引识别 UUID，并排除同一进程打开的 subagent rollout；Claude 从精确参数或 transcript 识别 session ID；Antigravity 从 presence lock 与 conversation 目录识别 conversation ID。即使 transcript 暂未生成，只要标识已经能够精确验证，也会立即保存。
- Core 在周期扫描以及桌面点击/载入 Agent 窗口的前后自动刷新恢复绑定。经过验证的 provider 与会话 ID 只写入 Mint 本机权限受限的 SQLite recovery 表，不进入手机 DTO、终端画面、Supabase 或公网；AI CLI 意外退出后可继续使用精确 ID 恢复。
- 已离线但保有恢复绑定的 Agent 会从 provider 的本机历史补全卡片摘要。创建时间优先使用真实会话时间，缺失时才使用 Linux 进程启动时间；运行文件夹优先使用会话自身记录的工作目录。
- Android 客户端仍为 0.1.7：本次手机卡片修复来自 Mint Core 的兼容 DTO，无需重新安装 APK。桌面/Core 版本升级到 0.6.11。

## English

- Fixed mobile cards missing creation time, working directory, first/latest user prompts, and the latest completed reply for some tmux Agents. Pane discovery now prefers the actual AI CLI root instead of an MCP or Node helper descendant.
- Codex identifiers are resolved from exact resume arguments, the root rollout, or the local thread index while excluding subagent rollouts. Claude uses exact arguments or transcripts; Antigravity uses its presence lock and conversation directory. A verified identifier is retained even before a transcript is created.
- Core refreshes recovery bindings during periodic scans and immediately before/after a desktop Agent is loaded. Provider IDs remain solely in the private Mint SQLite recovery table and are never projected to Android, Supabase, or the public endpoint.
- Offline saved sessions can supply card summaries from provider-local history. Session timestamps and working directories take precedence, with Linux process start time used only as a safe creation-time fallback.
- Android remains 0.1.7 because this is a backward-compatible Mint Core fix; desktop/Core is now 0.6.11.

# Agent Console v0.6.10

## 中文

- 修复 v0.6.9 在 Agent 没有预先保存会话 UUID、也没有配置启动命令时只创建空 bash tmux 的问题；现在绝不会把空 shell 当成已恢复的 AI CLI。
- 如果同名 tmux 仍存在但只剩一个经过验证的空 shell，点击 Agent 会在原 pane 中执行恢复；若 tmux 已消失，则复用原 session 名创建恢复进程。执行前会再次检查 pane PID、前台 shell 和进程树，检测到仍存活的 Codex、Claude 或 Antigravity 时不会替换。
- 对从旧版本升级、尚无恢复绑定的 Agent，Core 会读取 provider 的本机历史索引，以 Agent 名称、工作目录、首次观察时间和已绑定会话排除集合进行唯一可信匹配。`codex11` 的真实历史验证可唯一恢复到后缀 `155e5017` 的数据库结构任务。
- 若仍不能唯一确定，Codex 自动打开 `codex resume --all` 历史选择器，Claude 自动打开 `claude --resume` 选择器；不会使用 `--last` 猜测，也不会留下空 tmux。匹配成功后仍只在 Mint 私有账本保存 provider 和 UUID。

## English

- Fixed v0.6.9 creating an empty bash tmux when an Agent had neither a previously persisted conversation UUID nor a configured launch command. An empty shell is never reported as a recovered AI CLI now.
- A surviving single empty-shell pane is recovered in place after revalidating its pane PID, foreground shell, and process tree. A live Codex, Claude, or Antigravity descendant is never replaced; a missing tmux session is recreated under the exact configured name.
- Legacy Agents without a recovery binding use local provider history metadata, the Agent name, working directory, first-observed time, and already-bound conversation exclusions to select only one high-confidence conversation.
- If no unique match exists, Codex opens `codex resume --all` and Claude opens `claude --resume` for explicit user selection. Recovery never guesses with `--last` and never leaves an empty tmux behind.

# Agent Console v0.6.9

## 简体中文

- Mint 端点击 Agent 时新增分层恢复：原终端仍在时只聚焦；终端窗口关闭但 tmux Session 仍存活时重新打开终端并精确 attach；tmux Session 已退出时，在同名 tmux 中恢复该 Agent 最近经过验证的 AI CLI 会话。
- Core 会在 Codex、Claude Code 与 Antigravity 正常运行期间，仅在本机私有 SQLite 中保存 Agent、provider、会话 ID 和观察时间。恢复分别使用 `codex resume <SESSION_ID>`、`claude --resume <SESSION_ID>` 与 `agy --conversation <ID>`，不使用 `--last` 或 `--all` 猜测任务，也不会把会话 ID 发往手机或云端。
- 恢复操作使用原 Agent 的 tmux 名称与工作目录，并通过强制精确 tmux target、会话 ID 校验和每 Session 并发锁防止相似名称误命中及重复启动。恢复命令失败时不会留下伪装成已恢复 CLI 的保活 shell。
- 修复部分 tmux 版本在 Session 有效但没有 client 时让 `list-clients` 返回错误、从而无法重新打开终端的问题；现在额外读取准确的 `session_attached=0`，只在确定 detached 时创建新终端。
- Android 卡片在 AI CLI 已离线但具有精确恢复记录或启动命令时显示“恢复原会话并打开终端”。该操作是 Agent 级签名写请求，沿用 Message 授权、限流、防重放和持久幂等保护；恢复出新的 PID、pane 与 task 后，手机自动刷新并进入新终端。
- Android 版本升级到 0.1.7；桌面/Core 版本升级到 0.6.9；本机任务账本自动从 schema v2 安全迁移到 v3。

## English

- Desktop Agent clicks now use layered recovery: focus the original terminal when it exists, reopen and exactly attach a surviving detached tmux session, or resume the last verified provider conversation inside the same named tmux session after that session has exited.
- While Codex, Claude Code, or Antigravity is running, Core privately persists only the Agent, provider, conversation ID, and observation time in local SQLite. Recovery uses `codex resume <SESSION_ID>`, `claude --resume <SESSION_ID>`, or `agy --conversation <ID>` and never guesses with `--last`/`--all`; conversation IDs are not projected to mobile or cloud.
- Recovery reuses the configured tmux name and working directory, with forced-exact tmux targets, validated conversation IDs, and a per-session concurrency lock preventing prefix collisions and duplicate starts. A failed resume does not leave behind a keep-alive shell masquerading as the recovered CLI.
- Fixed tmux releases that report an error from `list-clients` for a valid session with no clients. Agent Console now independently verifies `session_attached=0` and opens a terminal only for that proven detached state.
- An offline AI Agent card on Android now offers **Resume saved session and open terminal** when an exact binding or launch command is available. This Agent-level signed write reuses Message authorization, rate limits, replay protection, and durable idempotency; after the new PID, pane, and task are verified, the phone refreshes and follows the replacement terminal.
- Android is now 0.1.7, desktop/Core is 0.6.9, and the private task ledger migrates safely from schema v2 to v3.

# Agent Console v0.6.8

## 简体中文

- 修复手机实时终端明明位于底部，却会在新画面到来后跳回中间的问题。旧实现设置新文字后只排队一次普通滚动，任务可能在 TextView 完成重新测量前执行，因而仍按上一帧高度计算“底部”。现在会等待新画面的布局测量完成，在预绘制阶段按新内容高度直接定位，并取消会改变焦点的 `fullScroll()`。
- 用户原本停留在底部时会持续跟随新内容；用户主动向上阅读时仍保留阅读位置。新增针对“旧高度与新高度不同”的滚动策略回归测试。
- 单窗格 tmux 实时终端顶部新增“历史/返回”。每次点击都通过受签名、限流、幂等和 Agent 消息权限保护的独立动作，向当前重新验证过的 pane 发送一次 Ctrl+T；第二次点击发送第二次 Ctrl+T，由 CLI 返回正常模式。
- Ctrl+T 不作为文本或控制字符混入普通消息，也不改变任务状态或版本。Core 在按键前后验证 session、pane、前台 PID 与进程启动时间；目标变化时安全拒绝。
- Android 版本升级到 0.1.6；桌面/Core 版本升级到 0.6.8。

## English

- Fixed the live Android terminal jumping from the bottom into the middle when a new frame arrived. The old implementation queued an ordinary scroll immediately after replacing text, which could run before TextView remeasurement and therefore used the previous frame's height. The app now waits for measured layout, computes the target from the new height during pre-draw, and no longer uses focus-changing `fullScroll()`.
- A reader at the bottom continues following new output, while deliberate upward reading retains its position. A regression test covers differing old and newly measured content heights.
- Verified single-pane tmux terminals now have a **History / Back** toolbar action. Every tap sends exactly one Ctrl+T through a separately signed, rate-limited, idempotent action protected by the Agent's Message grant; a second tap sends a second Ctrl+T so the CLI returns to normal mode.
- Ctrl+T is never smuggled through ordinary text input and does not mutate task status or version. Core verifies the session, pane, foreground PID, and process start time before and after the key; a changed target fails closed.
- Android is now 0.1.6 and desktop/Core is now 0.6.8.

# Agent Console v0.6.7

## 简体中文

- 修复 tmux 短会话名被解析到相似名称的问题。在当前真实环境中，裸目标 `codex` 会被 tmux 解析成 `codex3`；现在 Core、会话恢复与桌面聚焦统一使用强制精确目标 `=会话名:`，不会再读取或控制错误的 pane。
- 自动发现会按 tmux 的全局 pane ID 合并链接会话别名。同一 pane 同时由 `codex`、`codex-36` 等 session 名称指向时，只显示一次；任一别名已经配置为 Agent 后，其余别名不会再次出现。
- Android 终端页读取失败后会重新拉取工作区并跟随同一 Agent 的最新任务绑定。Core 重启、瞬时验证失败或任务 ID 更新后，不再对过期 ID 永久显示“画面暂时不可用，正在重试”。
- 远程卡片新增独立的“终端画面可用”能力标记。只有 Core 当前确实持有经过验证的 tmux 或直接终端绑定时，手机才开放终端入口；它与“消息”写权限分开判断。
- Android 版本升级到 0.1.5；桌面/Core 版本升级到 0.6.7。

## English

- Fixed short tmux session names resolving to similarly named targets. In the affected live setup, bare `codex` resolved to `codex3`; Core, session restore, and desktop focus now consistently use tmux's forced exact target `=session:` and cannot read or control the wrong pane.
- Discovery deduplicates linked-session aliases by tmux's globally unique pane ID. A pane exposed through names such as `codex` and `codex-36` appears once, and no alias is rediscovered after any linked name is configured.
- After a terminal-frame failure, Android refreshes the workspace and follows the same Agent's newest task binding. A Core restart, transient verification loss, or task-ID rotation no longer leaves the page retrying a stale ID forever.
- Remote cards now receive a separate terminal-availability capability. The terminal entry point is enabled only while Core holds a verified tmux or direct-terminal binding, independently of message write permission.
- Android is now 0.1.5 and desktop/Core is now 0.6.7.

# Agent Console v0.6.6

## 简体中文

- 手机端现在可以向未运行在 tmux 中的 Codex、Claude、Gemini CLI 与 Antigravity CLI 发送单行输入和 Ctrl+C。Core 在每次操作前验证原 PID/启动时间、命令行、PTY、工作目录以及唯一 X11 顶层窗口；任何歧义或进程变化都会拒绝操作。
- 非 tmux 终端不能通过子进程 PTY 安全读取终端模拟器的回滚文字，因此手机页面明确显示有界的实时状态/provider 会话摘要，并保留输入框；单窗格 tmux 仍提供完整实时文字画面。
- 自动发现新增 Google Gemini CLI（`gemini` 及 `@google/gemini-cli` Node 入口），沿用 Google Gemini/Antigravity provider 分类和标识。
- deb 新增 `xdotool` 必需依赖，与 `wmctrl` 配合完成经过验证的 X11 窗口输入；Wayland 直接输入继续安全地保持只读。
- Android 版本升级到 0.1.4，Agent 卡片会将可操作的非 tmux 会话标为“已验证直接终端”，并使用对应的状态/输入提示。

## English

- Mobile can now send one-line input and Ctrl+C to Codex, Claude, Gemini CLI, and Antigravity CLI processes that are not running in tmux. Before every effect, Core verifies the original PID/start time, command line, PTY, working directory, and one unique X11 top-level window; ambiguity or process replacement is refused.
- A child PTY cannot safely expose terminal-emulator scrollback, so direct mode explicitly shows a bounded live status/provider-session summary with an input composer. Verified single-pane tmux remains the full live-text path.
- Discovery now recognizes Google Gemini CLI (`gemini` and the `@google/gemini-cli` Node entry point) under the existing Google Gemini/Antigravity provider identity.
- The deb now requires `xdotool` alongside `wmctrl` for verified X11 window input. Wayland direct input remains fail-closed and read-only.
- Android 0.1.4 labels actionable non-tmux sessions as verified direct terminals and presents the matching status/input language.

# Agent Console v0.6.5

## 简体中文

- Android 0.1.3 不再使用由 Google Play services 动态下载的扫码界面，改为 CameraX 相机预览与随 APK 打包的 ML Kit 二维码模型；华为/鸿蒙安卓兼容环境在没有 Google Play 扫码模块时也可直接扫描。
- 手机端首次扫码会请求相机权限；无相机或拒绝权限时仍可使用粘贴配对内容，不影响其余功能。
- Mint 桌面端的一次性配对二维码旁新增“复制一次性配对内容”。复制内容包含当前配对密钥，与二维码同时在约五分钟后失效；密钥只经 Core、受信任的 Electron 主进程和系统剪贴板传递，不进入 renderer 页面、状态 DTO 或日志。
- Core 私有协议升级到版本 7，为桌面剪贴板动作增加单独方法；Gateway/公网接口没有获得读取配对内容的能力。

## English

- Android 0.1.3 replaces the Google Play services-delivered scanner UI with a CameraX preview and the bundled ML Kit barcode model, allowing compatible Huawei/HarmonyOS Android environments to scan without the Google Play scanner module.
- The app requests camera permission on first scan and retains the paste fallback when permission or a camera is unavailable.
- Desktop pairing now offers an explicit copy action for the active one-time pairing content. The secret expires with the QR in about five minutes and travels only through Core, trusted Electron main, and the OS clipboard—never renderer state, public DTOs, or logs.
- Private Core protocol version 7 adds the desktop-only clipboard method; the Gateway/public method allowlist cannot read pairing content.

# Agent Console v0.6.4

## 简体中文

- 修复点击已附加 tmux 的 Agent 时，在原始 CLI 窗口之外又启动第二个同步镜像窗口的问题。桌面端现在根据 tmux client 的创建时间和外层 TTY 定位最早的原始窗口；只在会话确定处于 detached 状态时才允许新建窗口。
- 如果已附加的 tmux 窗口无法准确识别，操作会安全失败并明确说明没有打开第二个终端，不再以重复 attach 作为回退。
- Android 0.1.2 修复实时终端位于底部时，周期画面更新后滚动位置跳回中间的问题；用户停留在底部时持续跟随最新内容，主动向上阅读时保持原位置。
- Android 后台状态刷新遇到单次短暂网络波动时不再弹出一闪而过的红色错误；连续三次失败才在顶部显示黄色重试状态，连接恢复后自动变绿。

## English

- Fixed clicking an Agent with an attached tmux client opening a second synchronized mirror beside the original CLI window. Desktop focus now identifies the oldest original client by creation time and outer TTY, and only opens a terminal when the session is positively detached.
- If an attached tmux desktop window cannot be identified exactly, focus now fails closed with an explicit no-duplicate message instead of falling back to another attach.
- Android 0.1.2 keeps the live terminal pinned to new output when the user was already at the bottom, while preserving the reading position after an intentional upward scroll.
- A single transient Android background refresh failure no longer flashes an alarming error. Three consecutive failures produce a persistent yellow retry state, which returns to green after recovery.

# Agent Console v0.6.3

## 简体中文

- 修复手机请求已经通过签名、时间窗和防重放校验后，Core 仍从手机签名时间起算内部 60 秒执行期限，导致有效消息被误报为“Remote action has expired”的问题。
- 消息、Interrupt 和审批操作的短期队列期限现在从 Core 接收请求的时刻起算；原有五分钟签名时间窗、一次性 nonce、设备授权和幂等保护保持不变。

## English

- Fixed valid mobile writes being reported as “Remote action has expired” because Core started its internal 60-second execution lifetime at the phone's signed timestamp even after the request passed signature, clock-window, and replay checks.
- Message, interrupt, and approval queue lifetimes now start when Core admits the request, while the existing five-minute signed-request window, one-time nonce, device grants, and idempotency protections remain intact.

# Agent Console v0.6.2

## 简体中文

- 修复桌面端重新开启“手机遥控”时，systemd 将 `/opt/Agent Console` 错误解析成 `/opt/Agentx20Console`，导致 Gateway 与 HTTPS 隧道以 `226/NAMESPACE` 失败的问题。
- Mobile Remote 的 systemd 沙箱挂载路径现在使用完整引号，可正确支持含空格的 deb 安装目录。
- 修复正常停止 autossh 隧道时被误记为退出码 1 的问题，避免界面把一次正常重启显示成服务失败。

## English

- Fixed desktop Mobile Remote regeneration turning `/opt/Agent Console` into `/opt/Agentx20Console`, which made the Gateway and HTTPS tunnel fail with `226/NAMESPACE`.
- Mobile Remote sandbox mount paths are now fully quoted so deb installation paths containing spaces work correctly.
- Treat an expected autossh shutdown as successful instead of recording exit status 1 during a normal service restart.

# Agent Console v0.6.1

## 简体中文

- 修复 Mint/systemd 用户服务中 Mobile Remote Gateway 因 `ProtectHome` socket 可见性冲突而以 `226/NAMESPACE` 跳过启动的问题。
- 修复 Gateway 的 systemd namespace 限制与 Electron Chromium 沙箱冲突、导致进程以 `SIGTRAP` 反复崩溃的问题；保留私有 Gateway socket 映射、桌面 Core socket 隔离及其余防护。
- Gateway 现在会等待 Core 的私有 socket 准备完成，可避免登录启动和 Core 重启时的竞态；`doctor --network` 可验证本地监听、两个服务和公网 HTTPS 全链路。
- 新增配套 Android 手机端。Pixel 6 竖屏客户端可浏览与电脑一致的“大类 → Project → Agent”目录树和详细 Agent 卡片，一次展示适合手机尺寸的 1～2 张卡片。
- 新增安全的 Mobile Remote Gateway：手机通过 VPS HTTPS 443、受限 autossh 回环反向隧道和 Mint 本地 Gateway 访问 Core，不需要 Tailscale，也不会修改 Tunnel DNS。
- Codex、Claude 与 Antigravity 在经过验证的单窗格 tmux 中运行时，手机可读取有界实时文字画面、粘贴一条完整命令并发送 Ctrl+C。普通终端或无法建立安全进程绑定的 Agent 保持只读。
- 手机配对使用 Supabase 邮箱身份、五分钟一次性二维码、双方六位安全码、Android Keystore P-256 设备密钥、请求签名、nonce/replay 防护、设备撤销和逐 Agent 最小权限。
- 手机只接收逐字段审查后的目录与卡片信息。终端画面最多 16 KiB，不写入 Supabase、远程任务账本或二维码；二维码不包含密码、访问令牌、设备私钥、VPS 私钥或 Supabase secret/service-role key。
- 桌面端“设置 → 手机遥控”提供配置、注册/登录、邮箱验证、开关、Doctor、添加/撤销手机以及状态、事件、消息、审批和 Interrupt 权限管理。
- deb 新增 `agent-console-remote` 管理命令与 `autossh` 依赖，并附带 localhost Gateway、systemd 用户服务、VPS Nginx/Caddy 模板和事务式安装/回滚脚本。
- 新增从域名、免费 HTTPS 证书、Supabase、VPS、Mint 服务到 Pixel 6 配对与故障诊断的中文逐步部署指南。
- 保留 v0.5.10 中的多 provider 自动发现、窗口聚焦、项目树、备注、目标、主题以及所有现有本地状态。

## English

- Fixed the Mobile Remote Gateway being skipped with `226/NAMESPACE` under Mint user-systemd because `ProtectHome` hid its private Core socket.
- Fixed a conflict between the Gateway unit's namespace restriction and Electron's Chromium sandbox that caused repeated `SIGTRAP` crashes, while retaining the private Gateway socket mapping, desktop Core socket isolation, and the remaining service hardening.
- The Gateway now waits for Core socket readiness across login startup and Core restarts; `doctor --network` verifies the local listener, both services, and the public HTTPS path end to end.
- Added the paired Android client. The Pixel 6 portrait UI browses the same Category → Project → Agent tree and complete Agent cards as the desktop, sized for one or two visible cards.
- Added the fail-closed Mobile Remote path through VPS HTTPS 443, a restricted loopback-only autossh reverse tunnel, the Mint localhost Gateway, and the private Core socket. No Tailscale or Tunnel DNS changes are required.
- Verified single-pane tmux sessions running Codex, Claude, or Antigravity can expose a bounded live text frame, atomic message paste, and Ctrl+C. Direct terminals and agents without an exact safe process binding remain read-only.
- Pairing uses Supabase email identity, a five-minute one-time QR, matching six-digit SAS confirmation, Android Keystore P-256 device keys, signed requests, replay protection, revocation, and per-Agent least-privilege grants.
- Only reviewed tree/card fields cross the Gateway. Terminal frames are capped at 16 KiB and are not stored in Supabase, the remote task ledger, or QR data. Passwords, access tokens, private keys, and Supabase secret/service-role keys never enter the QR.
- Desktop Mobile Remote settings now cover setup state, sign-up/sign-in, email verification, enable/disable, Doctor checks, pairing/revocation, and view/message/approve/interrupt permissions.
- The deb now ships the `agent-console-remote` administrator command, an `autossh` dependency, hardened user services, VPS Nginx/Caddy templates, and transactional install/rollback tooling.
- Added a start-to-finish Chinese deployment and troubleshooting guide covering DNS, HTTPS certificates, Supabase, VPS, Mint services, Pixel 6 pairing, and acceptance checks.
