# Agent Console 实机使用缺陷与回归清单

最后更新：2026-08-29
当前回归基线：Desktop/Core 0.6.27、Android 0.3.25

这份文档专门记录“单元测试和演示数据看起来正常，但在长期运行、多 Agent、真实 tmux、真实手机和升级环境中才暴露”的问题。它不是发布说明的重复，而是后续开发和发版的回归依据。

记录中不得写入真实 Agent 名称、Project 名称、会话 UUID、PID、公网域名、邮箱、Token、密钥、命令正文或终端输出。需要举例时统一使用虚构名称和截断标识。

## 状态定义

- **已修复**：代码已修改，并至少有一个自动化测试或打包验收覆盖；仍需保留实机回归。
- **已缓解**：已有明确运行规程或容量配置，但尚未从产品层彻底消除。
- **待改进**：原因已确认，当前不阻断主要功能，但还应增加产品级保护或自动检测。

## 已确认并修复的问题

| 编号 | 首要症状 | 根因 | 修复版本 | 必须保留的回归条件 |
|---|---|---|---|---|
| DEP-001 | Gateway 显示 `226/NAMESPACE`，或 Electron Gateway 以 `SIGTRAP` 反复退出 | systemd `ProtectHome`、私有 Socket 映射和 Chromium 沙箱的组合在真实 Mint 用户会话中冲突 | 0.6.1 | 用正式 deb 生成用户服务，验证 Core Socket 可见、Gateway 仅监听回环地址、进程不崩溃 |
| DEP-002 | `/opt/Agent Console` 被解释成 `/opt/Agentx20Console`，Gateway/Tunnel 无法启动 | 含空格路径在 systemd 沙箱挂载参数中的引用和转义不完整 | 0.6.2 | 解包后从真实 `/opt/Agent Console` 执行 `agent-console-remote install --enable`，三个服务和公网健康检查全部通过 |
| REM-001 | 已通过签名验证的手机操作仍报 `Remote action has expired` | Core 把内部60秒执行期限从手机签名时间而不是 Core 接收时间起算 | 0.6.3 | 使用签名时间接近外层允许边界的请求，确认消息只从 Core 接收时刻开始计算内部期限 |
| TMX-001 | 点击已附加的 Agent 又打开一个内容同步的第二终端窗口 | 聚焦失败后错误地用再次 attach 作为回退，没有区分 attached 与 detached | 0.6.4 | attached Session 只能聚焦最早原客户端；只有明确 `session_attached=0` 才能新开 attachment |
| MOB-001 | 实时终端更新后从底部跳回中间；后台单次刷新错误闪红字 | TextView 尚未重新测量就按旧高度滚动；瞬时失败直接升级成用户错误 | 0.6.4、0.6.8、Android 0.1.9 | 新旧帧高度不同、主动向上阅读、触摸、长按、文字选择和连续帧更新都必须保持正确锚点；三次连续失败前不显示持久告警 |
| TMX-002 | Session 名 `codex` 被 tmux 匹配到 `codex3`，读取或控制了错误 pane | tmux 裸 target 支持前缀和别名匹配 | 0.6.7 | Core、恢复、读取、输入和桌面聚焦全部使用强制精确 target `=session:`；链接 Session 按全局 pane ID 去重 |
| REM-002 | 某些 Agent 永久显示“正在获取经过验证的 tmux 窗格” | Core 重启或绑定变化后，Android 仍轮询过期 task ID | 0.6.7 | terminal-frame 失败后刷新 Dashboard，并按 Agent ID 跟随最新 task；终端能力与消息权限分开判断 |
| QR-001 | 华为/鸿蒙设备提示扫码组件不可用 | 扫码器依赖 Google Play services 动态模块 | Android 0.1.3 / Core 0.6.5 | APK 内必须包含 CameraX 与 ML Kit 模型；无 Google Play 环境能扫码，拒绝相机权限时仍可粘贴一次性配对内容 |
| REC-001 | AI CLI 退出后只出现空 bash；没有 UUID 时被错误当作恢复成功 | 恢复路径把保活 shell 当成 AI CLI，或在缺少唯一会话时创建空 Session | 0.6.9、0.6.10 | 精确 ID 恢复、唯一历史匹配、官方选择器和完全无候选四种路径都要测；空 shell 永远不能报告为已恢复 |
| SES-001 | 手机卡片缺少创建时间、目录和三段摘要，或显示错误 PID/会话 ID | pane 扫描选中了 MCP、Node helper 或 subagent，而不是真实 provider 根进程 | 0.6.11、0.6.12 | 每个 provider 都要包含根进程及多个辅助子进程；摘要、PID、UUID/Session ID 只能来自根会话 |
| REM-003 | 手机发送经常报 task state 不匹配；显示已发送但 CLI 无反应；历史路由不存在或会卡住巨大文件 | 状态版本漂移被误当作进程替换；粘贴和提交时序不可靠；历史依赖 live Ctrl+T 或旧 Gateway 路由 | 0.6.13 / Android 0.2.0 | 状态变化但进程身份不变时可写；正文原子粘贴并单独 Enter；历史必须按反向游标、最多512 KiB扫描和20条分页 |
| PKG-001 | deb 安装成功但普通用户无法读取 `app.asar`，Core 启动失败 | 在严格 `umask 0077` 下打包，应用树继承了仅所有者权限 | 0.6.14 | 每次发布都解包 deb/AppImage，验证运行文件对普通安装用户可读、可执行文件权限正确且包内没有签名密钥 |
| FOC-001 | 正在运行的 tmux CLI 经常提示无法识别窗口 | 唯一窗口标记写到了 pane 内部 PTY，不是桌面终端客户端 PTY | 0.6.15 | attached Session 聚焦真实原窗口；detached Session 只新开一次精确 attachment；短名称、多个客户端和多标签页分别测试 |
| INP-001 | 手机显示“已发送”但正文留在编辑框，必须再发“继续”；copy mode 中完全无反应 | bracketed paste 与 Enter 同批发送发生 TUI 竞态；tmux copy/view mode 吞掉输入 | 0.6.16 | 先粘贴、等待、重验 PID/启动时间/命令行、再单独 Enter；copy mode 先取消并重验；输入关闭或身份变化必须拒绝 |
| CRT-001 | 手机新建的 CLI 已在 tmux 中运行，却不能进入会话；点击恢复需49～78秒 | 新建命令是 `bash -lc 'provider; exec bash'`，shell 占有 pane/tpgid；恢复接口对不可能改变的 `exists` Session 仍扫描16次；Android 恢复没有复用幂等 ID | Desktop/Core 0.6.17、Android 0.3.3 | 新建四种 provider 都必须成为 pane 根；旧包装会话仅在唯一直接 AI 子进程、父 PID、Session、PTY、前台进程组全部一致时可控；`exists` 只扫描一次，新启动最多三次；相同恢复 request ID 只能执行一次 |
| HIS-001 | 历史按钮点击多次才出现内容，工具输出密集的会话尤其明显 | 旧 UI 把“当前 512 KiB 片段没有可显示消息”表现得像失败；只读 HTTPS 没有瞬时重试，provider 文件轮转或路径重复解析也会短暂返回不可用 | Desktop/Core 0.6.19、Android 0.3.8 | 双向游标必须单调前进；每个 Core 请求最多扫描512 KiB；Android 最多自动跨4个空片段并对只读请求重新签名重试；巨大单行、文件增长和轮转均不能一次读完整文件 |
| KEY-001 | 手机缺少 Tab、Enter、Esc、Ctrl 和常用斜杠命令，只能依赖完整文本提交 | 远程协议最初只有正文、Ctrl+C和旧历史切换，没有受限的通用终端按键动作 | Desktop/Core 0.6.19/0.6.21、Android 0.3.8/0.3.11 | 只允许 Tab、Enter、Esc 和明确 Ctrl 控制码；客户端不能提交 pane、Session或窗口；每次按键前后重验进程身份；Ctrl 锁定必须有视觉状态并能明确释放；Esc 保持在辅助行最右侧 |
| HIS-002 | Android 0.3.8/0.3.9 打开历史立即显示 `Gateway route was not found` | Core 已接受 `cursor/direction/filter`，但外层 HTTP Gateway 仍只放行旧的 `before/limit`，合法请求在签名转发前被误判为未知路由 | Desktop/Core 0.6.20 | 必须通过真实 HTTP Gateway 请求覆盖双向加载、用户筛选和游标；内层路由新增查询参数时必须同步外层语法白名单，非法值与重复参数仍须在转发前拒绝 |
| HIS-003 | “最早→更新”经常点击后没有新内容；读到末尾后 CLI 新增内容也无法继续取得 | 实机 Codex 文件可超过 500 MiB，连续纯工具记录达到 27 个 512 KiB 分页，而旧手机单次只跨 4 页；到达当时 EOF 后客户端又丢弃了续读位置 | Android 0.3.10 | 每个 Core 请求仍限 512 KiB；单次操作限 32 页/16 MiB并按 VPS 限速节奏执行；遇到消息、EOF、停滞游标或上限必须停止；保存 EOF 字节位置并验证文件增长后只读取追加记录 |
| REM-004 | 电脑端发现后加入或配置导入的 Agent 不会自动出现在手机，新配对手机也需要逐个勾选 | 旧逻辑默认拒绝，只在专用“新建 Agent”事务中调用一次授权；普通配置提交、批量导入与设备激活没有统一补齐入口 | Desktop/Core 0.6.21 | 新受管 Agent 对全部 active 手机补齐完整授权；新手机激活后补齐全部当前 Agent；已有部分或全 false 记录必须原样保留；重复扫描不得增加 revision 或重新开放权限 |
| HIS-004 | 历史搜索只能命中手机已经加载的少量记录，或为找一个词而尝试载入整份巨大 transcript | 客户端本地筛选无法覆盖未下载分页；无界服务端搜索会破坏既有内存、响应时间和 VPS 限速边界 | Desktop/Core 0.6.22、Android 0.3.12 | 用户与回复、双向游标、仅用户筛选、大小写和纯文本特殊字符都要覆盖；单次 Core 扫描仍限512 KiB，手机单次限32页/16 MiB；长消息后部命中必须返回含词片段并高亮，选择/复制不得失效 |
| MGT-001 | 手机无法修正 Agent 名称/显示名称，或只能为删除管理记录而回到电脑；误把“删除”实现为结束 tmux/CLI 会造成任务丢失 | 旧远程协议只提供查看、终端输入、恢复与新建，没有字段受限的配置写入；删除语义也没有与进程生命周期明确分离 | Desktop/Core 0.6.23、Android 0.3.13 | 修改只接受 `name/displayName`，不能改 tmux、命令、目录或进程目标；删除只过滤配置并重新编号，不调用终端/tmux结束动作；两者必须要求当前 View 授权、效果前复核和持久幂等；响应丢失重试只执行一次，电脑与其他手机随后同步 |
| NAV-001 | 左边缘右滑在部分页面目标不一致；工作站目录内完全无法触发，系统返回还会露出原介绍页 | 主 Activity 和独立 Dialog 各有自己的触摸分发，旧逻辑没有一份统一的页面层级；目录弹层也没有手势监听器 | Android 0.3.14 | 历史与实时终端都只能回 Agent 介绍；介绍再回目录；目录再回最近常用首页；三种返回入口目标一致；上下滚动、短滑、多指、长按选择与终端复制均不得误触导航 |
| INP-002 | 长提示只能挤在单行输入框内编辑；若直接把原输入框改成多行，又会破坏快速输入和键盘发送习惯 | 实时终端只有一个面向短命令的原子消息输入面，没有独立的长文本草稿界面 | Android 0.3.15 | 单行框、键盘发送和右侧发送按钮保持原样；`≡` 只为已验证 tmux Agent 打开全屏原生多行编辑器；回车只换行，复制/粘贴可用；关闭、系统返回与边缘返回均丢弃草稿，失败保留，成功只执行一次 bracketed paste 和一次 Enter |
| NAV-002 | Pixel 与华为/鸿蒙上从左边缘右滑直接回桌面，或一次跨过多个 App 页面 | App 在系统手势保留区同时解释原始 `MotionEvent`，系统随后又提交 Back；目录仍是普通 Dialog，且未识别页面会永久禁用 Activity 回调并落入退出 | Android 0.3.16 | 系统手势 inset 内只允许 AndroidX Back；无系统边缘手势时保留 App 兜底；同一物理手势重复投递只能提交一次；Activity 与 `ComponentDialog` 共享明确路由；Project/大类结果页也必须先回目录而不是退出 |
| IME-001 | 多行编辑器底部提交按钮被 Gboard 或华为输入法覆盖 | edge-to-edge 窗口只处理 system bars，`adjustResize` 在新 Android 上不能替代显式 IME inset 布局 | Android 0.3.16 | Android 11+ 按 `IME - systemBars` 抬升编辑器和操作行；Android 8-10 只使用 `adjustResize`；键盘显示/隐藏、导航条高度变化和两种输入法均不得产生遮挡或双重空白 |
| INP-003 | Android 17 / API 37 点击实时终端的 `≡` 后 App 立即闪退 | 动态创建的 `EditText` 调用 `setScrollbarFadingEnabled(false)` 后，系统首次绘制滚动条时在 `View.onDrawScrollBars` 对尚未建立的 `ScrollBarDrawable` 调用 `mutate()`，产生框架空指针；JVM 单测与普通 APK 编译不会执行该绘制路径 | Android 0.3.17 | 禁止恢复该强制常显调用；使用 App 自有滚动位置条；设备测试必须在 API 37 真正进入终端、点击 `≡`、截图渲染并写入至少80行，检查滚动条与底部操作区，同时确认日志无 `AndroidRuntime` 崩溃 |
| NOT-001 | Agent 在手机退到后台后完成却没有铃声/横幅，或断线重连后同一旧结果反复提醒 | 旧客户端只在可见页面定时刷新 Dashboard，没有 Android 后台执行入口、通知权限/渠道，也没有可持久续接的事件游标与完成指纹 | Android 0.3.18 | 首次 Dashboard 必须静默；后续新完成只提醒一次；断网重连、App 进程重建、手机重启和事件流 reset 均按游标/任务版本续接；无 View Events 权限的 Agent 不得泄露；监听渠道无声、回复渠道有铃声且服务不可导出；Pixel 和华为锁屏后台分别实测 |
| NOT-002 | 回复提醒占据屏幕上方整条区域，像系统横幅而不是左上角 Steam 成就框，并可能打断正在看的内容 | Android 高优先级通知渠道把视觉呈现交给系统/OEM，App 无法约束横幅的宽度、位置与动画；旧渠道一旦创建还会保留原级别 | Android 0.3.19 | 删除旧高优先级渠道，新渠道保持有声音的默认级别；前台由 App 在左上角绘制约4秒、不可交互、不抢焦点的有界卡片并排队；后台卡片必须经用户明确开启“显示在其他应用上层”，拒绝或撤销后仍须保留铃声与通知栏记录；Pixel 与华为分别检查前台、其他 App、锁屏和多 Agent 连续回复 |
| NOT-003 | 已授予悬浮权限，Agent 后台回复也会响铃，但左上角成就框在一次前后台切换后不再出现；提示框也无法直达实时终端 | 旧实现用动画 `withEndAction` 唯一负责释放静态显示锁；Activity/窗口在动画中停止或分离时，Android/OEM 可能不调用结束回调，于是所有后续卡片都被永久拦住；后台窗口还设置为完全不可触摸 | Android 0.3.23 | Activity 停止时同步清除其卡片，并在退出动画外设置独立清理超时，移除失败也必须释放队列；后台悬浮窗只允许卡片自身点击且不抢焦点、不拦截卡片外触摸；点击卡片或单次回复通知必须以一次性显式 Intent 直达仍 active 且有 terminal 权限的对应 Agent，否则退回介绍页；Pixel 与华为分别覆盖动画中切后台、连续两次回复、点击直达及未点击不切 App |
| DOC-001 | 介绍卡只保留回复末尾 50 字，终端原文中的 Markdown/LaTeX 无法阅读；历史长消息或搜索结果也只能看到 4000 字符片段 | 远程协议只有有界摘要和分页预览，没有按消息身份读取完整 provider 记录的专用只读边界；直接对高频终端帧实时渲染又会造成卡顿和公式重复编译 | Desktop/Core 0.6.24、Android 0.3.20 | 只允许 Core 验证过的 provider transcript；latest 首块固定到具体 history ID，分块不得串入新回复；单记录和响应均有上限；代码块不误识别公式；无网络/原始 HTML/JS bridge；同一文档复用且切换时只淘汰一个旧缓存；旧查看器不得被新完成事件强行替换 |
| NAV-003 | Agent 介绍页返回时错误打开工作站目录，而不是直接回到“最近常用”；最近首页返回反而退出 App | 统一路由表仍保留旧的“介绍页→目录→首页”层级，并把最近首页定义为没有 App 内父级 | Android 0.3.21 | 系统返回、Pixel/华为系统边缘手势和 App 兜底右滑必须共享“历史/终端→介绍页→最近首页”；最近首页返回打开目录，目录返回最近首页；介绍页与首页左上角均能显式打开目录；Project/大类结果页仍返回目录 |
| UI-001 | “最近常用”只能看到少量长条卡片，多 Agent 工作站需要频繁打开目录；改成两列后又可能出现文字拥挤或奇数末项被拉满 | 旧首页上限固定为8且每个 Agent 独占一行；没有针对半宽卡片、双列行和奇数项的布局约束 | Android 0.3.22 | 上限固定20；按最近使用时间并以 CLI 活动时间补齐，不按大类/Project分段；每行两张且奇数末项仍半宽；卡片至少98dp且低于旧高度两倍；Pixel 6/API 37真实渲染必须保留 provider、名称、tmux、状态与项目/状态颜色 |
| STA-001 | Codex、Claude 或 Antigravity/Gemini 已给出最终回复，但电脑与手机卡片始终显示“运行中”，因而回复铃声和左上角成就框也不触发 | provider inspector 已正确读出 `taskActive=false`，状态分类却继续落入通用 CPU/tmux/进程启发式；Codex 的完成被降为 `idle→unknown`，Antigravity 又可能被常驻 TUI 的 CPU 状态抬回 `running`，手机最终把两者都投影成 `working` | Desktop/Core 0.6.25 | 三家 provider 的明确完成信号必须优先于高 CPU、近期 pane 活动及残留 Thinking/Waiting 文本；完成后 task 保持 active/可继续输入但状态为 completed；下一条输入转回 running，下一次完成只产生一个新完成事件；首次升级轮换一次事件流并把批量纠正结果静默设为基线，不能补响历史回复 |
| HIS-005 | Codex 执行 `/fork` 后，新分支历史只剩当前文件中的几条内容；另一个 Agent 恢复分叉前 UUID 后，用户误以为原 Agent 历史被“抢走” | Codex 0.150 的 `history_mode=paginated` 不复制旧记录，而是在每个 rollout 的 `history_base` 中记录父线程和精确 `end_byte_offset`；旧读取器只打开叶文件，没有沿父链组成虚拟历史 | Desktop/Core 0.6.26 | 只跟随 provider-owned 根目录内、UUID/父 ID 一致、边界落在换行处的 `history_base`；检测循环、缺失、越界和超过32段时安全降级；父文件分叉后新增内容不得泄漏；每页仍最多扫描512 KiB，完整消息 ID 在多段间保持唯一 |
| HIS-006 | Antigravity 会话以前可读，后来介绍摘要和历史同时消失，但 CLI 本身仍能继续 | Agy 有时保留完整 `conversations/<id>.db/.pb`，却删除或未再生成派生的 `brain/<id>/.system_generated/logs/transcript.jsonl`；旧读取器错误地把“派生日志缺失”等同于“会话数据不存在” | Desktop/Core 0.6.26 | 先读 `transcript.jsonl`，再读 `transcript_full.jsonl`，两者都没有时只读验证官方 SQLite `steps` 表；Protobuf 只接受已知 USER_INPUT/PLANNER_RESPONSE 结构，工具步骤不显示，未知结构失败关闭；单页仍限512 KiB、完整消息限4 MiB，绝不为取历史而启动或改写 Agy 会话 |
| HIS-007 | Codex 分叉历史页能看到祖先内容，但介绍页第一条命令、最近命令和最近完成回复仍为空；有内容时第一条还可能错误显示 `AGENTS.md instructions` | 历史 API 已使用多段虚拟 source，卡片摘要仍只检查当前叶 rollout；真实分叉的叶文件可能只有 `session_meta`。Codex 又把工作目录 AGENTS 指令封装成 `role=user` 记录，单凭 role 无法区分人工输入 | Desktop/Core 0.6.27 | 介绍摘要沿与历史页相同的受信 `history_base` 链读取，每段严格停在 provider 的字节边界；正向取首个人工输入、反向取最近输入和最近完成，叶生命周期/工作目录保持当前分支；`# AGENTS.md instructions ... <INSTRUCTIONS>` 只作为合成上下文丢弃，普通用户消息不得误删；实机三代链和父分支后续写入必须回归 |
| CRT-002 | 手机新建 Agent 时只能启动空白 CLI；即使用户知道精确 UUID，也必须回电脑手动输入 provider 恢复命令 | 新建协议没有恢复 ID 字段，Core 只能使用固定裸 CLI 命令创建 tmux | Desktop/Core 0.6.26、Android 0.3.24 | UUID 必须先在所选 provider 的本地受信目录/数据库中精确验证，且不能已绑定给另一个现存 Agent；只允许 Codex/Claude/Antigravity 固定恢复模板，Gemini ID 不得冒充 Antigravity；成功后同步保存恢复绑定，重启、手机输入与历史读取必须指向同一会话 |
| NET-001 | 手机已经切到其他 App，仍持续下载完整目录或实时终端帧；反复前后台切换还可能留下重复定时链 | 可见页面的 `Handler` 定时任务只按页面代次失效，没有绑定 Activity 的 start/stop 生命周期；停止时页面类型未变化，旧回调返回后会继续自我调度 | Android 0.3.25 | Activity 不可见时8秒 Dashboard和1.25秒终端读取均为零；切回后立即更新且只有一条链；停止前排队、停止期间返回、快速连续切换三种旧回调均不得复活；后台签名事件流与回复提醒必须继续 |

## 已确认的运行风险

### OPS-001：升级后旧桌面进程仍引用已删除的二进制

状态：**待改进**。

实机现象：deb 已升级，Core 和磁盘版本是新版，但升级前启动的桌面 GUI 仍显示旧逻辑；`/proc/<PID>/exe` 指向带 `(deleted)` 的旧文件。旧 GUI 会周期性判断 Core 版本不匹配并重启 Core，Gateway 和 Tunnel 因 systemd 依赖关系一起波动，手机表现为先出现数次502或同步异常。

当前规程：升级前完全退出桌面 GUI；升级后确认只存在磁盘当前版本进程。后续产品改进应让旧 GUI 在发现自身可执行文件已删除或版本落后时停止重启 Core，并明确要求重启应用。

发版回归：保持旧 GUI 打开执行覆盖升级，观察至少两分钟；不得出现固定周期的 Core/Gateway/Tunnel 重启风暴。

### OPS-002：同一 Linux 用户的 inotify 实例耗尽

状态：**已缓解**。

实机现象：大量 Codex、Antigravity、Electron 和桌面应用共享 `fs.inotify.max_user_instances`。接近128的旧上限时，日志出现 `inotify_init() failed: Too many open files`；新 watcher、文件刷新、索引或应用初始化可能失败。

当前规程：工作站将 `fs.inotify.max_user_instances` 提高到至少512，并单独观察实例数、watch 数和文件描述符上限。提高上限后，已经初始化失败的进程需要重启一次才能重新建立 watcher。

注意：实例数、watch 数和事件队列是三个不同限制，不得看到 `ENOSPC` 就盲目同时扩大全部参数。

### OPS-003：大规模 Agent 下的完整扫描延迟

状态：**已缓解，继续观察**。

实机现象：数十个 tmux Session、provider transcript 和进程树同时存在时，一次完整扫描明显比测试夹具慢。若一个HTTP操作无上限重复扫描，会把本地计算延迟误判成网络延迟。

0.6.17 已把恢复路径限制为已有 Session 一次、新启动最多三次；Dashboard 后台轮询负责后续收敛。后续仍应为扫描各阶段增加耗时指标，并验证100个配置 Agent 时不会阻塞 Gateway 请求队列。

## 发布前必须执行的实机场景

自动化测试通过并不等于可以发布。涉及 Desktop/Core、Gateway、tmux 或 Android 时，至少完成以下相关场景：

- [ ] 保持一个旧版桌面 GUI 运行后执行覆盖升级，确认不会周期性重启服务；随后彻底退出旧 GUI并启动新版。
- [ ] `agent-console-remote doctor --network` 的配置、密钥、known_hosts、本地监听、Gateway、Tunnel和公网 HTTPS 全部通过。
- [ ] 使用手机分别新建 Codex、Claude、Gemini、Antigravity；tmux 中 provider 是 pane 根或唯一可信前台进程，首次扫描后手机能进入。
- [ ] 手动指定 tmux 名和自动分配名称各测一次；相似名称、链接 Session 和并发同名创建不得误接管。
- [ ] 关闭终端窗口但保留 tmux，桌面只重新 attach；完全结束 Session 后用精确会话 ID恢复。
- [ ] 对一个旧式 `shell → provider` 包装会话验证兼容绑定；再构造两个候选 provider，确认保持只读。
- [ ] 手机恢复请求模拟响应丢失并用相同 request ID 重试，Core 只能创建/respawn一次。
- [ ] 手机发送短命令、长命令、多行文本和中文；copy mode、输入关闭、PID变化和 pane变化分别验证。
- [ ] 从单行框打开全屏多行编辑器，分别验证回车换行、剪切/复制/粘贴、清空页面、系统返回、左边缘右滑、提交失败保留和成功关闭；直接 X11 Agent 的展开按钮必须保持禁用。
- [ ] 在 Pixel 的手势导航、Pixel 三键导航、华为/鸿蒙手势导航和华为三键导航中逐层验证“历史/终端 → Agent 介绍 → 最近首页 → 打开目录”；目录返回最近首页，每个物理手势只能执行一次；介绍页和首页左上角都能打开目录，Project/大类结果页仍返回目录。
- [ ] 用至少20个跨大类/Project的 Agent 检查最近首页：只按最近时间形成一个连续列表，每行两张，共最多10行；奇数末项保持半宽，长名称/tmux不挤掉状态，项目描边色与状态色保持原样。
- [ ] 分别使用 Gboard 与华为输入法打开多行编辑器：纵向滚动条持续可见，右上角没有叉，“清空页面”位于“提交”左侧，键盘出现/隐藏时编辑区和按钮不得被遮挡或留下重复高度空白。
- [ ] 手机在底部跟随输出、主动向上阅读、横向/纵向手势、长按选择、移动选择手柄和复制文字均不跳动。
- [ ] 巨大 provider 历史文件分别按“最新→更早”“最早→更新”分页，并分别启用“只看用户命令”；任何一次 Core 请求不得扫描超过512 KiB，连续巨大工具行仍须向正确方向推进。
- [ ] 对至少三代 Codex `/fork` 链从叶会话向前翻到第一条命令；父会话分叉后再写入一条内容，子会话不得看到。再用缺失 `transcript.jsonl`、只保留官方 trajectory DB 的 Antigravity 会话验证双向分页、搜索和完整回复排版。
- [ ] 在同一巨大历史中分别搜索只出现在用户输入、CLI 回复和超过4000字符回复后部的关键词；检查双向继续搜索、仅用户筛选、黄色高亮、长按选择与复制，且不得一次读取整份文件。
- [ ] 手机按从左到右 `Tab`、`Enter`、Ctrl、`/status`、`/fork`、`Esc` 分别发送；Esc 位于最右，Ctrl+C/Ctrl+R 锁定/释放颜色正确，多字符输入在 Ctrl 锁定时必须被手机拒绝，身份变化时 Core 必须拒绝按键。
- [ ] 通过电脑新建、手机新建、发现后批量加入和配置导入各增加 Agent，全部 active 手机应自动看到；新配对手机应取得现有 Agent；手动关闭部分/全部权限后反复扫描与重启不能恢复。
- [ ] 手机新建时分别以已存在的 Codex、Claude、Antigravity UUID 直接恢复到新 tmux，确认会话 ID、历史与实时终端一致；不存在、选错厂商、Gemini误用Antigravity ID和已被其他 Agent 占用四种情况均不得启动 tmux。
- [ ] 从手机修改 Agent 名称与显示名称，电脑端同步且 tmux Session 名不变；用测试 Agent 执行“仅移出 Agent Console”，确认配置消失但 tmux、CLI、PID 与 provider transcript 均保留，并验证响应丢失重试不会重复写入。
- [ ] Pixel 与无 Google Play扫码模块的华为/鸿蒙兼容设备分别完成扫码或粘贴配对。
- [ ] 首次进入真实工作站允许通知，确认不补报旧完成；再让两个不同 Agent 分别完成，前台只出现依次排队的左上角小卡片而没有系统横幅，且不抢终端输入焦点。卡片动画期间切到其他 App 后再触发一次回复，队列仍须恢复。未授予悬浮权限时后台仍响铃并保留通知栏记录；明确授予后切到其他 App 能显示同样小卡片，卡片外触摸不被拦截，撤销权限后立即回退。点击卡片或单次回复通知应直达对应 active Agent 的实时终端，离线或无 terminal 权限才进入介绍页；未点击不能主动切换 App。断网重连和重启手机不得重复报旧结果。华为/鸿蒙需分别验证自启动与“不受限制”电池策略。
- [ ] 分别从首页、Agent 介绍和实时终端切到其他 App，抓取至少30秒网络请求：后台不得出现8秒 Dashboard或1.25秒 terminal-frame读取，签名事件流心跳和回复提醒仍须继续；快速切换前后台五次后回到 App，只能恢复一条页面轮询链。
- [ ] 在接近真实 Agent 数量的环境观察至少10分钟，确认 Core、Gateway、Tunnel无固定周期重启，inotify和文件描述符有足够余量。
- [ ] 解包 deb/AppImage并检查权限；验证普通用户可启动 Core，包内不包含 `remote.env`、私钥、Token或签名密码。

## 新缺陷的登记模板

```text
编号：
状态：已修复 / 已缓解 / 待改进
首次发现版本：
用户可见症状：
稳定复现步骤：
直接证据：服务状态、时间线、数据库收据、进程树或精简日志
根因：
安全边界：修复不能放宽哪些验证
修复版本：
自动化回归：
实机回归：
是否涉及迁移、重新安装或重启：
```

调查时先建立时间线，区分手机网络耗时、VPS/Gateway耗时、Core队列耗时、tmux启动耗时和provider初始化耗时。不能只因为手机显示“连接失败”就把原因归到网络，也不能只因为进程存在就声称终端已经可以安全控制。
