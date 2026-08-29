# Agent Console Mobile v0.3.25（Desktop/Core v0.6.27 继续兼容）

## 中文

- 手机切换到其他 App 或屏幕不再可见后，立即暂停每 8 秒一次的完整工作站目录刷新，也暂停实时终端每 1.25 秒一次的画面读取；回到 Agent Console 时立即取一次最新状态，再恢复当前可见页面所需的单一轮询链。
- 前后台切换使用独立的可见性代次校验。切换前已经排队或正在返回的旧请求只能结束，不能在回到 App 后重新启动第二条重复刷新链。
- 后台回复提醒仍保留低流量的签名事件连接，因此 Agent 完成后仍可响铃并显示左上角成就框。目录页请求只读取 Core 已缓存的授权投影，不会触发 Mint 再做一遍进程扫描；历史内容仍只在用户点击加载、搜索或排版时读取。本次只需更新 Android APK。

## English

- Switching to another app or otherwise hiding Agent Console now immediately pauses the full workstation projection refresh that ran every eight seconds, as well as the 1.25-second live terminal-frame reader. Returning performs one current refresh and resumes exactly the polling required by the visible screen.
- A separate Activity-visibility generation rejects callbacks and responses scheduled before a stop/start transition, preventing a stale request from creating a second polling chain after the app returns.
- The low-bandwidth signed reply event stream remains active in the background, so completion sounds and achievement cards continue to work. Dashboard reads use Core's cached authorized projection and never initiate another Mint process scan; History remains explicitly user-driven. Only the Android APK needs updating.

# Agent Console Desktop/Core v0.6.27（Mobile v0.3.24 继续兼容）

## 中文

- 修复 Codex `/fork` 后历史页已经能显示完整父链，但 Agent 介绍页的“第一条命令、最近一条命令、最近完成回复”仍全部为空的问题。摘要现在与历史读取器使用同一条经过验证的 `history_base` 链，并严格遵守每一代的 `end_byte_offset`，不会把祖先会话在分叉后新增的内容混入当前分支。
- Codex 自动注入的 `# AGENTS.md instructions ... <INSTRUCTIONS>` 上下文不再被误认成用户输入。介绍卡和手机历史中的“只看用户命令”现在都从第一条真实人工输入开始。
- 已使用实机上的三代 `AI教育家_codex` 分叉链验证：叶 rollout 只有元数据时，仍可从祖先前缀恢复第一条命令、最近命令和最近完整回复。新增有界父链摘要、分叉后内容隔离及注入上下文过滤回归。本次只需升级 Mint Desktop/Core，Android 0.3.24 无需重装。

## English

- Fixed Codex fork history appearing correctly in the history viewer while the Agent introduction still showed empty first command, latest command, and last completed reply. Card summaries now use the same validated `history_base` chain and exact `end_byte_offset` boundaries, so post-fork ancestor turns cannot leak into the child.
- Codex-injected `# AGENTS.md instructions ... <INSTRUCTIONS>` context is no longer classified as user input. Both introduction summaries and the mobile user-only history filter now begin with the first real human command.
- Verified against the workstation's real three-generation `AI教育家_codex` chain, including a metadata-only leaf rollout. Added bounded fork-summary, post-fork isolation, and injected-context regressions. This is a Mint Desktop/Core-only update; Android 0.3.24 remains compatible.

# Agent Console Desktop/Core v0.6.26 + Mobile v0.3.24

## 中文

- Codex 分叉历史现在会安全跟随 provider 写入的 `history_base` 父链。Core 按每一代记录的精确 `end_byte_offset` 把祖先前缀与当前 rollout 组成虚拟历史，不复制或一次加载巨大文件，也不会把父会话在分叉后新增的内容混入子会话。循环、越界、伪造路径和超过32段的异常链均失败关闭；每个历史请求仍最多扫描512 KiB。
- 修复 Antigravity 会话数据库仍完整、但 `brain/.../transcript.jsonl` 消失后手机显示“无历史”的问题。读取顺序为 `transcript.jsonl`、`transcript_full.jsonl`、官方只读 trajectory SQLite/Protobuf；数据库回退只接受已知用户输入与无工具调用的模型回复，分页、搜索、只看用户和完整 Markdown/LaTeX 查看均可继续使用，且不会启动或改写原会话。
- 手机与电脑的新建 Agent 界面新增“恢复会话 UUID（可选）”。Core 必须先证明该 ID 存在于所选 Codex、Claude 或 Antigravity 的本地 provider 数据中，并确认没有被另一个现存 Agent 占用，才会在新 tmux 中使用固定的官方恢复命令启动并保存绑定。Gemini CLI 不会错误接受 Antigravity conversation ID。
- 新增真实三代 Codex 分叉链、精确父边界/循环保护、Antigravity DB-only 会话、双向分页/搜索/完整消息、UUID 厂商验证和新建 tmux 直接恢复回归。

## English

- Codex fork history now safely follows provider-authored `history_base` ancestry. Core presents immutable ancestor prefixes and the live rollout as one virtual history using each exact `end_byte_offset`, without copying or eagerly loading large files and without leaking post-fork parent turns. Cycles, invalid boundaries, untrusted paths, and overlong chains fail closed; every page remains capped at 512 KiB.
- Fixed Antigravity history disappearing when its conversation database remains intact but the derived `brain/.../transcript.jsonl` is absent. Resolution now tries `transcript.jsonl`, `transcript_full.jsonl`, then the official read-only trajectory SQLite/Protobuf store. The fallback accepts only known user-input and tool-free planner-response records and supports paging, search, user-only filtering, and complete Markdown/LaTeX documents without starting or mutating the provider session.
- Mobile and desktop Agent creation now accept an optional recovery UUID. Core proves that the ID belongs to the selected local Codex, Claude, or Antigravity provider and is not already bound to another current Agent before launching a fixed official resume command in the new tmux and persisting the binding. Gemini IDs are never conflated with Antigravity conversation IDs.
- Added regressions for a real-shaped three-generation Codex chain, exact fork boundaries and cycle protection, DB-only Antigravity history, bidirectional search/document reads, provider ownership validation, and direct restored-tmux creation.

# Agent Console Mobile v0.3.23（Desktop/Core v0.6.25 继续兼容）

## 中文

- 修复已授予“显示在其他应用上层”权限、后台回复也正常响铃，但左上角成就框可能从此不再出现的问题。旧版若恰好在卡片动画期间切到后台，Android 或厂商窗口系统可能丢失动画结束回调，使全局队列永久停在“正在显示”；新版在 Activity 停止时立即释放旧窗口，并用独立超时兜底清理，后续多个回复仍会逐个显示。
- 左上角成就框现在可以点击，点击后直接进入该 Agent 当前经过验证的实时终端，而不是先进入包含第一条、最近一条命令的介绍页；通知栏中的单次回复记录也使用相同直达行为。只有 Agent 已离线、任务不再 active 或没有终端权限时，才安全退回 Agent 介绍页。
- 后台卡片继续使用不获取键盘焦点、不拦截卡片外触摸的窄小悬浮窗口；只有用户主动点击这个 App 自己的提示框时才请求打开 Agent Console。新增前后台切换中断动画、队列恢复、卡片可点击和直达终端回归。本次只需更新 Android APK。

## English

- Fixed reply sounds continuing while opted-in top-left background achievements could disappear permanently. If the Activity stopped during an animation, Android or an OEM window stack could omit its completion callback and leave the global queue stuck. Activity stop now releases the stale window immediately, with an independent dismissal watchdog as a second guarantee.
- The top-left achievement is now clickable and opens that Agent's currently verified live terminal directly; the corresponding notification-drawer entry follows the same route. It safely falls back to the Agent introduction only when the task is offline/inactive or terminal access is unavailable.
- The background card remains a compact non-focusable overlay that does not intercept touches outside itself. Opening Agent Console is requested only after an explicit tap. New regressions cover foreground-to-background animation interruption, queue recovery, clickability, and direct terminal navigation. Only the Android APK needs updating.

# Agent Console Desktop/Core v0.6.25（Mobile v0.3.22 继续兼容）

## 中文

- 修复 AI CLI 已经给出最终回复、手机卡片却永久显示“运行中”的状态丢失。Codex 的 `task_complete`、Claude 的 turn-complete/最终 assistant 消息，以及 Antigravity/Gemini 的最终 planner response 现在都会优先转换为“已完成”，不会再被常驻 CLI 的 Linux 进程状态、CPU、tmux 最近活动或屏幕上的旧文字覆盖。
- 任务账本会把这次明确的 provider 完成状态保存为 `completed`，同时保持交互式 CLI 与 task 绑定为 active，因此手机仍可继续发送下一条命令；新命令到达后会重新转为“运行中”，下一次最终回复再转为“已完成”。这也恢复了 Android 回复铃声和左上角成就框所依赖的完成事件。
- 0.6.25 第一次打开现有任务账本时会只轮换一次远程事件流标识，让手机把批量纠正后的旧完成状态作为静默基线，避免升级瞬间为几十条历史回复连续响铃；后续真实的新完成仍按原有指纹逐条提醒。内部数据库结构版本保持不变，可安全回退读取。
- 新增三家 provider 的完成优先级回归，覆盖高 CPU、近期 tmux 活动以及残留 `Thinking/Waiting` 文本。Android 协议与 APK 无需变化，现有 Mobile v0.3.22 可直接使用本次 Core 修复。

## English

- Fixed completed AI CLI turns remaining permanently **Working** on mobile. Provider-owned Codex `task_complete`, Claude turn/final-assistant, and Antigravity/Gemini final planner signals now take precedence over the persistent CLI process state, CPU, recent tmux activity, and stale terminal text.
- The task ledger records the definitive state as `completed` while keeping the interactive task binding active, so a device can send the next prompt. A new prompt returns the task to `running`, and the next final reply completes it again. This also restores the completion events used by Android reply sounds and the top-left achievement card.
- On first opening an existing ledger, 0.6.25 rotates the remote event-stream identity exactly once. Mobile therefore treats the bulk correction of historical completed turns as a silent baseline instead of ringing for every old reply; subsequent genuine completions still notify normally. The private schema version is unchanged and remains rollback-readable.
- Added provider-neutral regressions for high CPU, recent pane activity, and stale Thinking/Waiting output. The wire protocol is unchanged, so Mobile v0.3.22 remains compatible.

# Agent Console Mobile v0.3.22（Desktop/Core v0.6.24 继续兼容）

## 中文

- “最近常用”首页容量从 8 个扩大到 20 个 Agent，并改为每行两张的等宽网格；奇数末项保持半宽，不会横向拉伸占满一行。
- 卡片改为适合半宽的紧凑竖向排版，适度增加高度但保持低于旧卡片两倍；继续显示 provider 标识、Agent 名称、tmux 名称和当前状态，并完整保留所属 Project 的颜色描边与状态颜色。
- 首页不按大类或 Project 分段，继续按设备最近使用顺序排列，并以 CLI 最新活动时间补齐从未点选的 Agent。新增 20 条上限、两列十行以及 Pixel 6/API 37 真实渲染回归。本次只需更新 Android APK。

## English

- Expanded Recent Home from 8 to 20 Agents and changed it to an equal-width two-column grid. An odd final item remains half width instead of stretching across the row.
- Reflowed each card into a compact half-width vertical layout with a modest height increase that remains below twice the old height. Provider identity, Agent name, tmux name, live status, Project border color, and status colors are preserved.
- Recent Home has no category or Project sections. Device-local recency remains the primary order, with latest CLI activity filling unseen entries. New regressions cover the 20-item cap, two-column ten-row geometry, and a rendered Pixel 6/API 37 screen. This is an Android-only update.

# Agent Console Mobile v0.3.21（Desktop/Core v0.6.24 继续兼容）

## 中文

- 统一修正 Agent 介绍页的返回目标：Android 系统返回、Pixel/华为系统边缘手势和 App 左侧右滑现在都直接回到“最近常用”首页，不再自动打开工作站目录。
- “最近常用”首页执行返回会打开工作站目录；目录内返回会收起目录并回到“最近常用”。Agent 介绍页和首页的左上角 `☰` 都可随时显式打开目录，Project、大类和全部 Agent 结果页仍按原层级返回目录。
- 保持历史/实时终端先回所属 Agent 完整介绍页的既有规则，并新增纯路由回归，分别锁定介绍页、最近首页、目录和工作站筛选页的目标。本次只需更新 Android APK。

## English

- Corrected the unified Agent-introduction Back target. Android Back, Pixel/Huawei system-edge Back, and the app fallback edge swipe now go directly to Recent Home instead of opening the workstation directory.
- Back on Recent Home reveals the workstation directory, and Back inside the directory closes it to Recent Home. The top-left menu remains an explicit directory entry from both Recent Home and every Agent introduction; Project, category, and All-Agent result pages retain their existing directory parent.
- History and Live Terminal still return first to the owning full Agent introduction. Pure route regressions now pin every affected destination. This is an Android-only update.

# Agent Console Desktop/Core v0.6.24 + Mobile v0.3.20

## 中文

- 实时终端在当前任务完成后于顶部显示“查看最新回复”。它读取 provider transcript 中最后一条完整 Agent 回复，不再复用介绍卡片里仅有的末尾 50 字摘要，并在独立全屏窗口中排版 Markdown 与 LaTeX。
- 历史页每条用户或 Agent 消息右上角新增“排版”。按钮以该条消息的固定 `history-字节偏移` 读取完整正文，因此搜索片段或 4000 字符预览也能打开原消息；公式区域和代码块可横向滚动，整页可纵向滚动并保留原生选文/复制。
- 新增专用、只读、设备签名的完整消息 API。Core 只接受自身验证过的 Codex、Claude 或 Antigravity transcript 绑定，单条记录上限 4 MiB，响应以 96,000 个 UTF-16 单元分块；`latest` 首块立即固定为具体历史 ID，防止生成新回复时把两条内容拼接在一起。
- 手机与 Core 均只保留一个完整文档缓存。再次打开同一内容会复用已经排版的 WebView 和阅读位置；主动切换另一条消息时才销毁旧缓存。新完成事件不会打断仍在查看的旧文档。渲染器完全随 APK 离线提供，禁用原始 HTML、远程网络、文件跨域与 JS bridge；Markdown/KaTeX 仅在用户点击后执行，不参与流式终端刷新。
- 新增完整记录、固定分块、Gateway 查询白名单、单文档缓存策略及 Android WebView 渲染回归。该功能需要同时升级 Desktop/Core 0.6.24 与 Android 0.3.20。

## English

- A completed live task now exposes **View latest reply** at the top of the terminal. It reads the complete latest provider response rather than the 50-character card suffix and opens it in a dedicated full-screen Markdown + LaTeX viewer.
- Every visible user or Agent history message has a top-right typeset action. It resolves the exact `history-byteOffset` record, so bounded previews and search excerpts still open the full original message; the document scrolls vertically and wide formulas or code scroll horizontally.
- Added a dedicated signed read-only message-document API bound to Core-verified Codex, Claude, or Antigravity transcripts. Records are capped at 4 MiB and returned in bounded chunks; a `latest` read is pinned to a concrete history ID after its first chunk so a new completion cannot splice replies.
- Android and Core each retain one full document cache. Reopening the same selection reuses its compiled WebView and scroll state, while selecting a different message destroys the previous cache. New completions never replace an already-open old document. The APK-bundled renderer disables raw HTML, networking, cross-file access, and JavaScript bridges, and runs only after an explicit tap.
- Added full-record, pinned-chunk, Gateway allowlist, single-cache, and Android WebView rendering regressions. This feature requires Desktop/Core 0.6.24 and Android 0.3.20 together.

# Agent Console Mobile v0.3.19（Desktop/Core v0.6.23 继续兼容）

## 中文

- 回复提醒不再使用占据屏幕上方的 Android 高优先级横幅。新版回复渠道降为有铃声、振动和通知栏记录但不主动探出的默认级别；升级时会删除旧的横幅渠道，避免沿用旧设置。
- Agent Console 在前台时，回复会从屏幕左上角滑入一个类似 Steam 成就提醒的紧凑小卡片：显示 provider、Agent 名称和“已回复”，约 4 秒后自动滑出。多个 Agent 同时回复会排队显示；卡片不可点击、不接收触摸或键盘，因此不会打断终端输入。
- 若希望切换到其他 App 后仍显示同样的左上角小卡片，可在铃铛设置中一次性开启 Android 的“显示在其他应用上层”特殊权限。该权限完全可选；不授权时后台铃声和通知栏记录仍然有效。Pixel 6 / API 37 已完成真实渲染、自动消失、非交互性、默认级别声音渠道与旧渠道清理回归。
- 此更新只需安装 Android APK；Desktop/Core 0.6.23 无需重装。

## English

- Reply alerts no longer use Android's full-width high-importance heads-up banner. The replacement channel uses default importance for sound, vibration, and notification-drawer history without visual intrusion, and the obsolete banner channel is removed during upgrade.
- While Agent Console is foreground, a compact Steam-achievement-style card slides in at the top left with the provider, Agent name, and replied state, then dismisses after about four seconds. Concurrent completions queue; the card is non-clickable, non-touchable, and cannot steal keyboard focus.
- Showing the same card over another app is an explicit opt-in through Android's special **Display over other apps** access. This is optional: background sound and notification-drawer history continue without it. Pixel 6 / API 37 device tests cover rendering, timed dismissal, non-interactivity, the audible default-importance channel, and legacy-channel removal.
- Only the Android APK needs updating; Desktop/Core 0.6.23 remains compatible.

# Agent Console Mobile v0.3.18（Desktop/Core v0.6.23 继续兼容）

## 中文

- 新增默认开启的 Agent 完成提醒。首次连接真实工作站时，Android 会请求通知权限；以后任何该手机仍有“查看事件”权限的 Agent 得出新结果，系统会播放当前通知铃声，并显示“Agent 名称 已回复”的高优先级横幅。点击横幅直接进入对应 Agent 的完整介绍页。
- 后台提醒使用 Android `remoteMessaging` 前台服务维持已有的设备签名事件流，并保留一条无声常驻通知。它不新增公网接口，不绕过逐 Agent 授权；Supabase Token、Android Keystore 设备私钥和事件签名边界保持不变。Pixel 可直接后台运行；华为/鸿蒙还应在系统管家中允许自启动并关闭本 App 的电池优化。
- 首次启动只把当前状态保存为静默基线，不补报旧回复；之后以工作站事件游标和 `task ID + version` 持久去重。断网、Gateway 重连、App 进程重启或手机重启后会安全续接，不会因同一完成状态重复响铃。顶部新增铃铛入口，可关闭提醒或打开系统通知渠道设置。
- 新增 JVM 事件解析/完成判定测试，以及 Pixel 6 / API 37 设备回归：验证无声监听渠道、有铃声的高优先级回复渠道、不可导出的 `remoteMessaging` 服务、通知标题和持久化去重基线。此更新只需安装 Android APK；Desktop/Core 0.6.23 无需重装。

## English

- Added default-on Agent completion alerts. After the first notification permission prompt, every newly completed result visible to the paired device uses the current system notification sound and a high-priority “Agent name replied” banner. Tapping it opens that Agent's full introduction card.
- Background delivery uses an Android `remoteMessaging` foreground service and the existing device-signed event stream, with a silent ongoing monitor notification. It adds no public route and preserves per-Agent grants, Supabase tokens, Android Keystore identity, and request-signing boundaries. Huawei/HarmonyOS users should additionally allow autostart and exempt the app from battery optimization.
- The first snapshot is a silent baseline. Durable event cursors and `task ID + version` fingerprints then suppress duplicates across disconnects, Gateway reconnects, app-process restarts, and phone reboots. A new toolbar bell can disable alerts or open system channel settings.
- Added JVM event/dedup tests and Pixel 6 / API 37 device coverage for the silent monitor channel, audible high-priority reply channel, non-exported `remoteMessaging` service, notification title, and durable baseline. Only the Android APK needs updating; Desktop/Core 0.6.23 remains compatible.

# Agent Console Mobile v0.3.17（Desktop/Core v0.6.23 继续兼容）

## 中文

- 修复 Android 17 / API 37 上点击实时终端底部 `≡` 后立即闪退。直接堆栈确认是动态创建的 `EditText` 在强制关闭滚动条淡出后，Android 框架首次绘制时于 `View.onDrawScrollBars` 对尚未建立的 `ScrollBarDrawable` 调用 `mutate()`，并非远程连接、输入法或返回手势故障。
- 多行编辑器不再进入上述系统滚动条绘制路径，改由 App 绘制持续可见的轻量滚动位置条；它随内容高度与滚动位置更新，文本可完全容纳时自动隐藏。回车换行、原生选择/复制/粘贴、清空页面、提交、IME 顶起和关闭丢弃草稿的语义均保持不变。
- 新增 Pixel 6 / API 37 设备渲染回归：自动进入 Agent 与实时终端、点击 `≡`、实际截图渲染、写入 80 行文本，并检查滚动位置条以及编辑区与提交按钮不重叠。此更新只需安装 Android APK；Desktop/Core 0.6.23 无需重装。

## English

- Fixed an immediate crash after tapping `≡` on Android 17 / API 37. The captured stack showed `View.onDrawScrollBars` calling `mutate()` on an uninitialized `ScrollBarDrawable` after scrollbar fading had been forcibly disabled on a programmatic `EditText`; networking, IME handling, and Back navigation were not involved.
- The multiline editor now bypasses that framework scrollbar draw path and renders a small persistent app-owned position thumb that follows text height and scroll position and hides when all content fits. Newlines, native selection/copy/paste, Clear Page, Submit, IME avoidance, and draft-discard behavior are unchanged.
- Added a Pixel 6 / API 37 rendered-device regression that enters an Agent and Live Terminal, taps `≡`, captures real frames, inserts 80 lines, and checks both the custom thumb and editor/action separation. Only the Android APK needs updating; Desktop/Core 0.6.23 remains compatible.

# Agent Console Mobile v0.3.16（Desktop/Core v0.6.23 继续兼容）

## 中文

- 修复 Pixel 与华为/鸿蒙设备从左边缘右滑可能一次跨越多层页面甚至直接回到桌面的问题。系统手势保留区现在只交给 AndroidX Back 回调；三键导航或系统没有占用的边缘才使用 App 原始触摸兜底，并对同一物理手势的重复回调去重。
- 实时终端、历史、Agent 介绍、Project/大类结果页和工作站目录统一使用一套路由：历史/终端 → Agent 介绍 → 工作站目录 → 最近常用首页。工作站目录改用支持系统返回分发的 `ComponentDialog`；只有从最近常用根页面继续返回才退出 App。
- 多行编辑器继续由 `≡` 打开，移除右上角容易误触的关闭叉。编辑区提供持续可见的纵向滚动条；底部改为同一悬浮行内的“清空页面”和“提交”。
- `adjustResize` 与 IME WindowInsets 共同适配 Gboard、华为输入法等停靠式键盘：键盘出现时编辑区和操作按钮整体抬升到键盘上方，旧版 Android 继续使用窗口缩放以避免重复位移。

## English

- Fixed a Pixel and Huawei/HarmonyOS edge-back failure where one physical left-edge swipe could cross multiple in-app levels or return directly to the launcher. The system-owned gesture inset now relies exclusively on AndroidX Back callbacks; the raw-touch fallback runs only outside that inset, and duplicate deliveries are coalesced.
- Live Terminal, History, Agent introduction, workstation selections, and the directory now share one route: History/Terminal → Agent introduction → workstation directory → Recent Agents home. The directory uses `ComponentDialog` so system gestures and button Back enter the same dispatcher.
- The multiline editor still opens from `≡`, removes the easy-to-hit top-right close action, keeps a non-fading vertical scrollbar, and places Clear Page to the left of Submit in one floating bottom row.
- `adjustResize` plus IME WindowInsets keeps the editor and actions above docked Gboard and Huawei keyboards without double-applying legacy window resize behavior.

# Agent Console Mobile v0.3.15（Desktop/Core v0.6.23 继续兼容）

## 中文

- 实时终端底部继续保留原有单行输入框和右侧“发送”按钮；发送按钮左侧新增紧凑的 `≡` 按钮。单行输入框的键盘发送动作、Ctrl 锁定和辅助键行为均不改变。
- 点击 `≡` 会打开占满 App 内容区的多行编辑器。软键盘回车只插入换行，编辑器支持 Android 原生剪切、复制、粘贴、全选和文本选择；已有单行草稿会转入编辑器。
- 多行页右上角 `×`、Android 系统返回键或左边缘右滑都会关闭编辑器并彻底丢弃草稿。底部中央提供独立悬浮“提交”按钮；提交失败时保留文本以便重试，成功后清空并回到实时终端。
- 多行内容仍按一个有界消息通过 tmux bracketed paste 发送，内部换行不会变成多次命令提交，最后只追加一次独立 Enter。出于防止意外执行多条 shell 命令的既有安全边界，未运行在 tmux 中的 X11 直接终端继续只支持单行输入，`≡` 在该模式下禁用。

## English

- Live Terminal keeps the existing one-line composer and right-side Send action, adding a compact `≡` button immediately to Send's left. Existing keyboard Send, latched Ctrl, and shortcut-key behavior are unchanged.
- `≡` opens a full-content multiline editor. Keyboard Enter inserts a newline, and Android's native cut, copy, paste, select-all, and selection actions remain available. Any current one-line draft moves into the editor.
- The top-right close action, Android Back, or left-edge swipe discards the draft and returns to Live Terminal. A compact floating Submit button sits at bottom center; failed delivery retains the draft, while success clears it and closes the editor.
- A multiline prompt is delivered through tmux as one bounded bracketed paste followed by exactly one separate Enter. Direct X11 terminals remain intentionally one-line-only to avoid turning embedded newlines into unintended shell submissions, so their expand action is disabled.

# Agent Console Mobile v0.3.14（Desktop/Core v0.6.23 继续兼容）

## 中文

- 手机左边缘右滑现在严格遵循同一条导航层级：会话历史和实时终端都回到所属 Agent 的完整介绍页；介绍页再返回会打开工作站目录；目录再返回会清除树节点选择并进入“最近常用”首页。
- 工作站目录位于独立弹层窗口，过去无法接收主页面的边缘手势；0.3.14 为目录窗口增加了同一套手势分类器。上下滚动、短距离移动、多指操作和长按选文仍不会被误判为返回。
- 左上角返回按钮、Android 系统返回键和左边缘右滑共用相同目标。即使从实时终端顶栏进入历史，退出历史也不会回到终端，而会回到显示第一条命令、最近一条命令和最近完成回复的 Agent 介绍卡。

## English

- Left-edge swipe now follows one explicit hierarchy: History and Live Terminal return to the owning Agent introduction; that introduction returns to the workstation directory; and the directory returns to the Recent Agents home while clearing its tree selection.
- The workstation directory is a separate dialog window and previously could not receive the Activity gesture. Android 0.3.14 gives that window the same classifier while continuing to reject vertical scrolling, short movement, multi-touch, and long-press selection drags.
- Toolbar Back, Android system Back, and left-edge swipe share the same destinations. History always returns to the full Agent introduction, even when opened from Live Terminal.

# Agent Console Desktop/Core v0.6.23 + Mobile v0.3.13

## 中文

- 手机端每个完整 Agent 介绍卡新增“修改 Agent 名称与显示名称”。其中“显示名称”对应电脑端的“终端标题”；保存后由唯一 Core 写入本地配置，并立即同步到电脑端及其他手机，但不会重命名 tmux Session。
- 新增“从 Agent Console 删除”，并使用明确的二次确认。删除只移除 Agent Console 的受管配置记录，不结束正在运行的 tmux 或 AI CLI，不删除 Codex、Claude、Antigravity 的 provider 会话历史；以后仍可通过发现进程重新加入。
- 两项管理操作均要求该手机是已激活、已签名且仍拥有该 Agent 查看权限的本人设备。Gateway 只接受固定字段，客户端不能借修改接口改变 tmux 名、命令、目录或进程目标；写入采用持久幂等收据，网络重试不会重复执行。
- Agent 远程卡片新增只读 `displayName` 字段与 `manage` 能力标记。Android 0.3.13 对旧 Core 保持只读兼容，但要真正保存或删除必须同时安装 Desktop/Core 0.6.23。

## English

- Full Android Agent cards can now edit both the Agent name and display name. Display name maps to the desktop terminal title; Core remains the sole state writer, and editing never renames the tmux session.
- Android can remove an Agent from Agent Console after an explicit confirmation. This removes only the managed configuration record: it never terminates tmux or the AI CLI and never deletes provider transcript history, so the process can be discovered and added again later.
- Both writes require an active signed owner device that still has View access to the Agent. Gateway accepts only the two reviewed name fields (or an empty removal body), and durable idempotency prevents a network retry from applying a state mutation twice.
- The remote card adds a read-only `displayName` and a `manage` capability. Android 0.3.13 remains read-only compatible with older Core versions, but Desktop/Core 0.6.23 is required to save or remove Agents.

# Agent Console Desktop/Core v0.6.22 + Mobile v0.3.12

## 中文

- 手机端每个 Agent 的独立历史页新增关键词搜索。搜索同时覆盖用户输入和 Codex、Claude、Antigravity 的可显示回复，采用不区分中英文大小写的纯文本匹配；“最新 → 更早”“最早 → 更新”和“只显示用户输入的命令”仍可与搜索组合使用。
- 搜索在 Core 内按既有字节游标分段完成，不会先把整份 transcript 下载到手机，也不会一次读取数百 MiB 的会话文件。每个 Core 请求仍最多扫描 512 KiB，单次手机操作仍最多自动跨 32 段/16 MiB；没有命中时可以沿当前方向继续搜索。
- 每条搜索结果会把所有命中位置标成黄色背景，并继续支持 Android 原生长按选择和复制。若关键词位于一条超过 4000 字符的长回复后部，Core 会返回包含首次命中的有界片段，而不是只返回开头导致结果不可见。
- Gateway 与 Core 同步加入了严格的 `query` 白名单、单值检查、120 字符上限和控制字符拒绝；合法搜索仍经过设备签名、Agent 查看权限和已验证 provider 会话绑定。此功能需要同时更新 Desktop/Core 0.6.22 与 Android 0.3.12。

## English

- Every Agent History screen now supports literal, case-insensitive search across both user prompts and displayable Codex, Claude, or Antigravity replies. Search composes with newest/oldest paging and the user-only filter.
- Core performs search inside the existing byte-cursor pages. Each Core request remains capped at 512 KiB and one mobile action at 32 pages/16 MiB, so a multi-hundred-MiB transcript is never loaded or transferred wholesale.
- Android highlights every visible match with a yellow background while preserving native selection/copy. For a match late in a message longer than 4,000 characters, Core returns a bounded excerpt containing the match.
- Gateway and Core enforce the same single-value `query` allowlist, 120-character bound, control-character rejection, signed-device authorization, Agent View grant, and verified provider-session binding. Install Desktop/Core 0.6.22 together with Android 0.3.12.

# Agent Console Desktop/Core v0.6.21 + Mobile v0.3.11

## 中文

- 手机同步改为“受管即默认完整同步”。只要 Agent 通过电脑新建、手机新建、发现进程后加入或配置导入进入 Agent Console 的管理范围，Core 就会为每台已激活的本人配对手机补齐查看、消息、Interrupt 与审批权限；手机下一次正常刷新即可看到，无需逐个手动勾选。仅被扫描发现、尚未加入 Project 的候选进程不会越过管理边界。
- 新配对手机从云端待同步变为已激活时，也会自动获得当前全部受管 Agent。自动补齐只处理数据库中“尚无授权记录”的设备/Agent 组合；任何已经保存的部分关闭或全部关闭记录都被视为用户明确屏蔽，后续扫描、重启、新增 Agent 和重新同步均不会将其打开。
- 电脑端“设置 → 手机遥控 → Agent 权限”已改为说明默认开放、手动关闭的规则。授权仍逐 Agent 持久保存，撤销设备、签名、nonce、防重放、进程身份复核和 Gateway 路由边界均保持不变。
- 手机实时 CLI 输入辅助行改为从左到右 `Tab`、`Enter`、`Ctrl`、`/status`、`/fork`、`Esc`，把容易误触的 Esc 放在最右侧。Tab、Enter 与 Esc 都是单次真实按键；Ctrl 仍为可锁定修饰键，两个斜杠按钮仍输入并提交固定命令。
- Tab 和 Enter 经过与 Esc/Ctrl 相同的消息授权、签名、限流、幂等及目标复核，只能发往当前重新验证的 tmux pane 或唯一 X11 CLI 窗口。请同时更新 Desktop/Core 0.6.21 与 Android 0.3.11；旧手机仍兼容新 Core。

## English

- Managed Agents now default to full mobile synchronization. Whenever an Agent enters Agent Console through desktop creation, mobile creation, discovery import, or a configuration import, Core fills missing View, Message, Interrupt, and Approve grants for every active paired owner device. Discovery candidates that have not been added to a Project remain outside the managed boundary.
- A newly paired phone receives every current managed Agent when it becomes active. Reconciliation inserts only missing device/Agent rows: any existing partial or all-false grant is a durable manual restriction and is never reopened by scans, restarts, later additions, or synchronization.
- Desktop Mobile Remote settings now explain the default-on/manual-opt-out behavior. Per-Agent persistence, device revocation, signatures, replay protection, process-identity checks, and Gateway routing boundaries are unchanged.
- The live mobile CLI shortcut row is now `Tab`, `Enter`, `Ctrl`, `/status`, `/fork`, `Esc`, placing the easy-to-hit Esc key at the far right. Tab, Enter, and Esc send one real key; Ctrl remains latched and the slash buttons still submit fixed commands.
- Tab and Enter use the same signed, authorized, rate-limited, idempotent, target-revalidated path as the existing terminal keys. Install Desktop/Core 0.6.21 together with Android 0.3.11; older mobile clients remain compatible with the new Core.

# Agent Console Mobile v0.3.10（Desktop/Core v0.6.20 继续兼容）

## 中文

- 修复“最早→更新”经常点击后看不到内容。实机统计发现最大 Codex 历史超过 500 MiB，连续纯工具/内部记录最长达到 27 个 512 KiB 分页；手机现在每次点击可按低于 VPS 10 r/s 限速的节奏跨过最多 32 页、合计最多 16 MiB，遇到可显示消息后立即停止。
- 保持安全边界：每个 HTTPS/Core 请求仍只扫描最多 512 KiB，手机最多保留 120 条显示记录，不会把整份巨大历史载入内存，也不会向 CLI 发送按键或暂停任务。
- 正向读取到当前文件末尾后不再丢失位置；按钮变为“检查新增记录”，以后 CLI 追加消息时从旧末尾继续。若本次只有工具记录或暂无新增，页面会明确说明扫描进度，不再表现得像点击失效。
- 只需更新 Android APK 到 0.3.10；刚安装的 Desktop/Core 0.6.20 无需再次更新。

## English

- Fixed forward History taps that appeared to do nothing. Real Codex transcripts exceed 500 MiB and can contain 27 consecutive 512 KiB pages of tool/internal records. One tap now paces through at most 32 pages or 16 MiB below the VPS 10 r/s edge limit and stops as soon as visible messages are found.
- Each HTTPS/Core request remains bounded to 512 KiB, the phone retains at most 120 entries, and History never sends keys to or pauses the live CLI.
- Forward mode preserves the current EOF byte checkpoint and exposes **Check for new records**, allowing later CLI appends to be read without restarting from byte zero. Empty progress and a caught-up tail are now reported explicitly.
- Only Android needs updating to 0.3.10. Desktop/Core 0.6.20 remains compatible.

# Agent Console Desktop/Core v0.6.20 + Mobile v0.3.9

## 中文

- 修复手机历史页显示 `Gateway route was not found`：外层 HTTP Gateway 的安全查询白名单现在与 Core 历史路由一致，正确接受 `cursor`、`direction`、`filter`、`limit` 以及旧版 `before`。
- 新增真实 HTTP Gateway 回归测试，覆盖“最新→更早”“最早→更新”“只看用户命令”、游标翻页，以及非法参数、重复参数仍在转发前被拒绝。
- 手机 APK 不需要再次更新；安装 Desktop/Core 0.6.20 并重启 Core、Gateway 与 Tunnel 后，Android 0.3.9 的历史页即可恢复。

## English

- Fixed `Gateway route was not found` on Android History. The outer HTTP Gateway query allowlist now matches the Core history router and accepts `cursor`, `direction`, `filter`, `limit`, and legacy `before`.
- Added real HTTP Gateway regressions for both paging directions, user-only filtering, cursors, and rejection of malformed or duplicate query parameters.
- The Android APK does not need another update. Install Desktop/Core 0.6.20 and restart Core, Gateway, and Tunnel for Android 0.3.9 History.

# Agent Console Mobile v0.3.9（Desktop/Core v0.6.19 继续兼容）

## 中文

- 手机初始“最近常用”首页改为高密度迷你卡片，最多显示 8 个最近 Agent；每张只保留 provider 图标、Agent 名称、tmux 名称和实时状态，不再在首页铺开 Project、时间、PID、目录、命令摘要、备注和操作按钮。
- 点击迷你卡片会进入原有的完整 Agent 介绍页，因此第一条命令、最近一条命令、最近完成回复、会话 ID、恢复和实时终端入口全部保留。大类、Project 与“全部 Agent”页面也继续使用完整卡片。
- 此次只需把 Android APK 更新到 0.3.9；Desktop/Core 0.6.19 与远程协议 v8 无需重新安装或变更。

## English

- The initial **Recently used** home now shows up to eight dense mini cards. Each contains only the provider badge, Agent name, tmux session name, and live status; project metadata, timestamps, PID, working directory, prompt summaries, notes, and actions no longer expand the home screen.
- Tapping a mini card opens the existing full Agent introduction, preserving prompt summaries, provider session ID, recovery, History, and live terminal actions. Category, Project, and **All Agents** views retain full cards.
- Only Android needs updating to v0.3.9. Desktop/Core v0.6.19 and remote protocol v8 remain compatible.

# Agent Console Desktop/Core v0.6.19 + Mobile v0.3.8

## 中文

- 手机历史页新增两种独立的有界加载顺序：`最新 → 更早` 从文件尾向前翻页，`最早 → 更新` 从文件头向后翻页。两种顺序都可勾选“只显示用户输入的命令”；筛选在 Core 端解析 provider 记录时完成，手机不会先接收再隐藏 Agent 回复。
- 修复历史记录经常需要点击多次的问题。Core 缓存已验证的 transcript 路径、文件打开/读取遇到瞬时变化时重试并在轮转后重新解析；Android 对安全的只读 GET 使用新 nonce 自动重试。若 512 KiB 片段只有巨大工具输出，单次操作会自动跨过最多 4 个空片段，但仍不会一次载入完整会话文件。
- 实时 CLI 输入框上方新增 `Esc`、`Ctrl`、`/status` 和 `/fork`。Esc 发送一次；Ctrl 是有颜色提示的手机端锁定键，保持期间在输入框填入一个英文字母或支持的控制符并点击发送，即向已验证终端发送对应 Ctrl 组合，再次点击 Ctrl 才释放。`/status`、`/fork` 会各输入并提交一次。
- 新增严格的 `POST /v1/tasks/:id/keys` 路由。客户端不能指定 tmux target 或窗口 ID；Core 只接受 Esc 和有限 Ctrl 组合，并在效果发生前后重新验证 Agent 当前 task、provider、PID/启动时间、pane 或 X11 窗口身份。
- 需要同时更新 Desktop/Core 0.6.19 与 Android 0.3.8；未向 GitHub 或文件站上传本次构建。

## English

- History now supports bounded newest-to-older and oldest-to-newer paging. Either direction can be filtered to user commands only, with filtering performed inside Core rather than after transferring assistant messages to the phone.
- History reads now cache approved transcript paths, retry transient file/network failures, re-resolve rotated files, and automatically cross up to four empty 512 KiB tool-output chunks per tap without loading an entire transcript.
- The live composer adds Esc, a visibly latched Ctrl modifier, `/status`, and `/fork`. Terminal keys use a new allowlisted route and retain the same exact tmux/X11 identity checks as other remote effects.
- Install Desktop/Core v0.6.19 together with Android v0.3.8. This build is local only and has not been uploaded.

# Agent Console Mobile v0.3.7（Desktop/Core v0.6.18 继续兼容）

## 中文

- 历史记录页的所有返回方式现在统一回到所属 Agent 的介绍卡：包括屏幕左侧右滑、系统返回键和左上角返回按钮。即使历史从实时 CLI 顶栏进入，也不再返回 CLI；介绍卡会继续显示第一条命令、最近一条命令和最近完成回复。
- App 初次打开后的 Dashboard 改为独立“最近常用”首页，以完整 Agent 卡片显示最多 4 个最近在本手机访问的 Agent，并将访问顺序按工作站持久保存在设备私有存储。首次升级尚无访问记录时，按 Agent 最近活动时间补齐；失效或已撤权的 ID 会自动忽略。
- 左上角工作站目录入口改为带边框的圆形按钮。目录面板右上角新增 `×`，点击后收起面板、清除树节点选择并只显示“最近常用”首页；目录内同时保留“首页 · 最近常用”“全部 Agent”以及完整大类/Project/Agent 树。选中 Agent 后仍自动居中并高亮。
- 最近使用记录只保存 Agent ID，不保存命令、终端内容、凭据或会话 Token；断开并清除手机会话时会一并清除。此次只需更新 Android APK 至 0.3.7，Desktop/Core 0.6.18 无需重装。

## English

- Every History exit path now returns to that Agent's introduction card: left-edge swipe, system Back, and the toolbar Back action. History opened from the live CLI no longer returns to the CLI.
- The initial dashboard is now a dedicated **Recently used** home showing up to four full Agent cards. Device-local MRU order is persisted per workstation; a first run fills the list by latest Agent activity and silently ignores removed or unauthorized IDs.
- The workstation directory uses a bordered circular toolbar button and adds a top-right close action. Closing clears the tree selection and reveals only the recent home, while **Home · Recently used**, **All Agents**, and the full category/Project/Agent tree remain available. A selected Agent is still centered and highlighted.
- Only Agent IDs are retained for recency and they are cleared with the local mobile session. No command, terminal content, credential, or token is stored. Only Android needs updating to v0.3.7; Desktop/Core v0.6.18 remains compatible.

# Agent Console Mobile v0.3.6（Desktop/Core v0.6.18 继续兼容）

## 中文

- 从单个 Agent 介绍卡打开“工作站目录”时，目录会在完成真实布局后自动定位到上一个选中的 Agent，并尽量让该行位于可视区域垂直中央；靠近树顶部或底部时自动夹取到有效滚动边界。
- 定位使用当前大类/Project/Agent 树的实际行高和目录可视高度，不依赖固定行数，因此 Agent 名称换行、状态标签和不同屏幕高度不会导致明显偏位。只有存在已选 Agent 时才自动定位，其他目录入口仍从原始位置显示。
- 本次只需更新 Android APK 至 0.3.6；Desktop/Core 0.6.18 无需重装。

## English

- Opening the workstation directory from a single-Agent introduction card now scrolls to the previously selected Agent after real layout and places that row as close as possible to the viewport center, clamped at the top and bottom boundaries.
- Positioning uses measured row, tree, and viewport heights rather than fixed row counts, so wrapped names, status chips, and different screen heights remain accurate. Other directory entry states keep their existing initial position.
- Only Android needs updating to v0.3.6; Desktop/Core v0.6.18 remains compatible.

# Agent Console Mobile v0.3.5（Desktop/Core v0.6.18 继续兼容）

## 中文

- 手机正在显示单个 Agent 的介绍卡（包含第一条命令、最近一条命令和最近完成回复）时，可从屏幕左侧边缘向右滑，直接打开“工作站目录”；行为与点击左上角菜单完全一致，并保留当前 Agent 在大类/Project 树中的高亮位置。
- 只有确实选中一个仍存在的 Agent 时才启用这个入口；“全部 Agent”、大类和 Project 页面仍是根页面，不会被边缘手势关闭。原有的上下滚动、短滑动、长按选择以及从非边缘位置开始的触摸排除规则保持不变。
- 本次只需更新 Android APK 至 0.3.5；Desktop/Core 0.6.18 无需重装。

## English

- A right swipe beginning at the left edge of a single-Agent introduction card now opens the workstation directory exactly like the top-left menu button, preserving the current Agent highlight in its category/Project tree.
- The route is enabled only for a valid selected Agent. All-Agent, category, and Project dashboards remain navigation roots, while the existing vertical-scroll, short-swipe, long-press, and non-edge rejection rules stay intact.
- Only Android needs updating to v0.3.5; Desktop/Core v0.6.18 remains compatible.

# Agent Console Desktop/Core v0.6.18 + Mobile v0.3.4

## 中文

- 手机端 Agent 介绍卡的基础信息区域新增“tmux 名称”，排列在 PID 与运行文件夹之间；已配置的名称可以长按选择复制，没有 tmux 的 Agent 明确显示“未配置”。实时 CLI 页面保持不变。
- Core 只向已经取得该 Agent 查看权限的已配对设备投影经过格式验证的 tmux 名称。手机的读取、输入、恢复和中断操作仍只能使用授权 Agent ID，客户端不能提交 tmux target，也不会额外获得启动命令、匹配规则或日志路径。
- 这是远程响应的向后兼容新增字段，Core 协议保持 v8。需要同时安装 Desktop/Core 0.6.18 与 Android 0.3.4 才能显示名称；新手机仍能连接旧 Core，只会显示“未配置”。

## English

- Added the configured tmux session name to the mobile Agent introduction card between PID and working directory. Configured names are selectable; Agents without tmux explicitly show **Not configured**. The live CLI screen is unchanged.
- Core exposes only a syntax-validated tmux name to paired devices with View permission for that Agent. All remote actions remain addressed by authorized Agent ID; clients cannot submit a tmux target and still receive no launch command, match rule, or log path.
- This is a backwards-compatible response field and protocol v8 remains unchanged. Install Desktop/Core v0.6.18 and Android v0.3.4 together to display it.

# Agent Console Desktop/Core v0.6.17 + Mobile v0.3.3

## 中文

- 修复从电脑或手机“新建 Agent”后 Codex/Claude/Gemini/Antigravity 虽已在 tmux 中运行，手机却只能看到卡片、无法进入实时会话的问题。新建命令现在使用 `exec`，让固定 AI CLI 直接拥有 pane 根进程和前台进程身份，不再留下 `bash -lc 'provider; exec bash'` 包装层。
- 兼容 v0.6.14～v0.6.16 已经创建且仍在运行的旧包装会话：只有唯一直接 AI 子进程同时匹配预期 provider、父 PID、Linux Session、PTY 和前台进程组时才建立控制绑定；多子进程、后台进程或身份变化继续安全拒绝。升级不会杀死或重建现有 CLI。
- 修复“Session 已存在但不可绑定”时恢复接口仍连续执行 16 次全工作站扫描、导致服务器请求耗时 49～78 秒并超过 Android 20 秒读取超时的问题。已有 Session 现在只复核一次；真正启动/恢复新进程最多复核三次，之后由工作区正常轮询继续跟踪。
- Android 恢复 Agent 改用持久幂等 request ID。HTTPS 响应丢失或超时时重试只会读取同一收据，不能重复 respawn 或启动第二个 CLI。
- 新增 `docs/REAL-WORLD-BUG-REGISTER-ZH.md`，集中记录实机使用中暴露的隐性缺陷、根因、修复版本、仍需关注的运行风险以及发布前必测场景。
- Core 协议保持 v8。为完整获得进程结构、恢复时序和手机幂等修复，请同时安装 Desktop/Core 0.6.17 与 Android 0.3.3。

## English

- Fixed newly created Codex, Claude, Gemini, and Antigravity tmux Agents appearing on mobile without an actionable terminal. Fixed provider launches now use `exec`, making the AI CLI the pane root instead of leaving a non-interactive shell above it.
- Existing v0.6.14-v0.6.16 wrapper sessions remain usable without interruption only when exactly one direct provider child matches the expected provider, parent PID, Linux session, PTY, and foreground process group. Ambiguity still fails closed.
- Removed the 16 full-workstation scans that kept recovery requests open for 49-78 seconds when an unchanged session could not bind. Existing sessions get one proof scan; actual launches get at most three before normal dashboard polling takes over.
- Android recovery now reuses a durable idempotency request ID, so a lost or late HTTPS response cannot respawn or start a provider twice.
- Added a real-world defect and regression register. Protocol v8 is unchanged; install Desktop/Core v0.6.17 and Android v0.3.3 together for the complete fix.

# Agent Console Mobile v0.3.2（Desktop/Core v0.6.16 继续兼容）

## 中文

- 手机工作区顶栏原本只有一个容易忽略的“＋”，现在改为明确的“＋ 新建”。
- 左侧“工作站目录”顶部同时新增“＋ 在 tmux 中新建 Agent”主按钮；两个入口都会打开同一创建表单，可选择 Project、Codex/Claude/Gemini/Antigravity、工作目录、目标、备注及手动或自动 tmux 名称。
- 本次只改善入口可见性，不改变创建协议；只需把 Android APK 更新至 0.3.2，Desktop/Core 0.6.16 无需重装。

## English

- Replaced the easy-to-miss plus-only dashboard action with an explicit **＋ New** label.
- Added a second prominent **Create Agent in tmux** action at the top of the workstation directory drawer. Both entries open the existing Project/provider/tmux creation form.
- This is a discoverability-only Android update. Install Mobile v0.3.2; Desktop/Core v0.6.16 and protocol v8 remain compatible.

# Agent Console Mobile v0.3.1（Desktop/Core v0.6.16 继续兼容）

## 中文

- CLI 详情页新增左边缘右滑返回：从屏幕左侧 32 dp 范围内起手并明显向右滑，会回到工作区 Dashboard，而不是退出 App。
- 历史页、新建 Agent 页和配对页使用同一手势并返回各自真正的上一级；Dashboard 作为根页面不会被这个 App 内手势关闭。
- 手势分类会排除上下滚动、距离不足、反向滑动、多指操作以及长按后才开始的选文拖动。CLI 正在选择文字时手势完全停用，继续保留系统原生选择手柄与复制菜单；确认触发返回时，会先向原控件发送取消事件，避免同时误点按钮或改变输入框。
- 本次只需把 Android APK 更新至 0.3.1；Desktop/Core 0.6.16 与远程协议均不变。

## English

- Added left-edge swipe-to-go-back on CLI details. A deliberate right swipe beginning within 32 dp of the left edge returns to the workspace dashboard instead of exiting the app.
- History, Create Agent, and pairing screens use the same gesture and preserve their real parent navigation. The dashboard remains the root and is never closed by this app-level gesture.
- Vertical scrolling, short or reverse movement, multi-touch, and motion beginning after a long press are rejected. Active terminal selection disables the gesture, and a recognized swipe cancels the child touch before navigation to avoid accidental clicks or editor changes.
- Only the Android APK changes to v0.3.1. Desktop/Core v0.6.16 and the remote protocol remain compatible.

# Agent Console Desktop/Core v0.6.16（Android v0.3.0 继续兼容）

## 中文

- 修复手机显示“命令已发送”但正文只停留在 CLI 编辑框、必须再发“继续”才开始工作的竞态。Core 不再把 bracketed paste 与 Enter 塞进同一个终端输入批次；现在先粘贴正文，按消息长度等待 220～600 毫秒让 TUI 提交编辑状态，再重新验证原 pane、PID、进程启动时间与命令行，最后单独发送 Enter。
- 修复 tmux pane 处于 copy/view mode 时，手机正文和“继续”都被 tmux 完全吞掉的问题。发送前和提交前都会检测 `pane_in_mode`；用户明确点击“发送”时，Core 会退出该临时模式，确认 pane 恢复正常输入后才继续。显式禁用输入的 pane 仍安全拒绝。
- 非 tmux 的 X11 终端采用相同的有序提交：先向唯一验证窗口输入正文，等待并再次验证进程与窗口，随后单独发送 Return；不再把换行字符附在同一次 `xdotool type` 中。
- 所有步骤均不经过 shell；消息仍受 8 KiB、控制字符、单 pane、provider、PID、启动时间和命令行哈希约束。若正文与提交键之间进程或窗口发生变化，Core 不会把 Return 误送给 shell。
- 本次只需更新 Mint Desktop/Core 至 0.6.16，Android v0.3.0 无需重新安装。

## English

- Fixed a race where mobile reported success while the prompt remained in the CLI editor until another “continue” message supplied a later Enter. Bracketed paste and Enter are now ordered as separate terminal events with a bounded 220–600 ms editor-settle interval and an exact process recheck in between.
- Fixed tmux copy/view mode swallowing both message text and submit keys. Core leaves that transient mode after an explicit Send request, verifies normal pane input again, and refuses panes whose input was explicitly disabled.
- Direct X11 terminals now follow the same ordered path: type text into the uniquely proven window, revalidate process and window identity, then send Return separately.
- No message content reaches a shell. Existing message limits and pane, provider, PID, start-time, and command-line identity checks remain enforced; Return is withheld if the target changes after text entry.
- Only Mint Desktop/Core 0.6.16 must be updated. Android v0.3.0 remains compatible and does not need reinstalling.

# Agent Console Desktop/Core v0.6.15（Android v0.3.0 继续兼容）

## 中文

- 修复“发现进程”中的 tmux AI CLI 无法聚焦：旧逻辑把窗口唯一标记写入 tmux pane 的内部 PTY，而不是桌面终端客户端 PTY，因此 pane 标题变化但 GNOME Terminal 窗口无法被识别。
- 对仍有桌面客户端的 tmux，会验证并聚焦最早的原始客户端窗口，不会额外创建同步镜像；对已经完全 detached、实际没有桌面窗口的 tmux，会新开一个终端精确 attach 到该 Session，并按当前屏幕工作区居中到 3/5 大小。
- 非 tmux 进程仍沿用 PID、TTY 与唯一窗口标记验证，无法证明唯一窗口时继续安全拒绝。

## English

- Fixed discovery focus for AI CLIs inside tmux. The old path wrote its unique identity to the pane PTY rather than the desktop terminal client's PTY, so the pane title changed while GNOME Terminal remained unidentifiable.
- An attached tmux session now focuses its verified oldest original client without creating a mirrored terminal. A proven detached session, which has no desktop window to focus, opens exactly one terminal attached to that exact Session and centers it at three fifths of the current work area.
- Direct non-tmux processes keep the existing PID, TTY, and unique-window validation and remain fail-closed when no exact window can be proven.

# Agent Console Mobile v0.3.0（Desktop/Core v0.6.14）

## 中文

- 电脑端 Project 页和手机端顶栏新增“新建 Agent”：可选 Codex、Claude、Gemini 或 Antigravity，设置 Project、名称、运行文件夹、目标、备注与工作区恢复，然后直接在独立 tmux 中启动。tmux 名可手动输入，也可由 Core 自动分配不重复名称。
- 新建操作是 Core 唯一写入的事务：客户端不能传入任意 shell 命令，Core 只会从四个固定 CLI 入口中选择，并验证 Project、文件夹、已配置 Agent 和实际 tmux Server。手动同名或启动瞬间的同名竞态都不会误接管现有窗口。
- 手机新建请求沿用 Supabase 所有者验证、设备 P-256 签名、限流、nonce 与持久幂等收据。网络中断后使用同一 request ID 安全重试，不会因为第一次响应丢失而重复创建；新 Agent 会自动授权给已激活的本人配对设备。
- Gemini CLI 即使以 Node 作为前台可执行文件，Core 也会通过命令行与进程身份双重验证它，手机可正常查看和输入；卡片说明会区分 Gemini 与 Antigravity。通过 nvm 等登录 shell 环境安装的 Claude 也能被 systemd Core 正确找到。
- 修复严格 `umask 0077` 下生成的 deb 可能把 `app.asar` 等程序文件安装为仅 root 可读，导致本机 Core 无法启动的问题。打包阶段现在统一正规化应用树权限，发布验收会解包检查每个必需文件。
- 本次 Core 协议升级到 v8；请同时安装 Desktop/Core 0.6.14 和 Android 0.3.0。

## English

- Desktop Project views and the Android toolbar can now create an Agent directly. Choose Codex, Claude, Gemini, or Antigravity; set its Project, name, working directory, goal, note, and restore preference; then start it in a dedicated detached tmux session. Core can allocate a readable collision-free name or validate a manual one.
- Creation remains a Core-owned transaction. Clients cannot provide a shell command: Core derives one fixed provider executable and validates the Project, directory, configured Agents, and live tmux server. Manual conflicts and late creation races are refused rather than attaching to an unrelated session.
- Mobile creation uses owner authentication, the device P-256 signature, local rate limits, nonce protection, and a durable idempotency receipt. Network retries reuse one request ID, and successful Agents are granted to active paired owner devices automatically.
- Gemini remains actionable when its foreground executable is Node because Core now binds its verified command line as well as PID/start time and provider. Cards distinguish Gemini from Antigravity, and login-shell discovery finds Claude installations managed by tools such as nvm.
- Linux packaging now normalizes the installed application tree even under `umask 0077`; release verification extracts the packages and rejects root-only `app.asar` or other unreadable runtime files.
- Core protocol is now v8. Install Desktop/Core 0.6.14 and Android 0.3.0 together.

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
