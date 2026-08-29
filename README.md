# Agent Console

Agent Console 是运行在 Linux Mint 上的本地 AI Team 控制中心，原生管理 Codex CLI、Claude Code CLI、Gemini CLI 与 Antigravity CLI。它不把几十个终端塞进一个窗口，而是先回答 CEO 真正关心的问题：哪些 Project 正在运行、哪些 Agent 在思考、哪些在等人、哪里出错了，以及怎样单击回到准确的终端窗口。

![Agent Console Project editor](docs/assets/project-edit-v031.png)

## 当前版本已经实现

- 新增 **Local Console Core**：它以当前 Linux 用户身份在后台运行；关闭桌面窗口后，本机扫描和精简任务状态仍会继续。服务使用 `KillMode=process`，停止或重启 Core 时不会主动向 tmux Session 与 Agent 子进程发送终止信号。
- Core 是 `mission-control-state.json` 的唯一写入者。桌面端通过带 SHA-256 revision 的本机协议提交修改，不会在 Core 暂时离线时偷偷退回第二套写盘逻辑。
- 生产安装包中的 Core 使用 desktop/Gateway 两个当前用户私有的 Unix Socket；目录权限 `0700`、Socket 权限 `0600`，Core 本身不监听任何 TCP 端口。协议 v8 会校验客户端预期 channel，并用互斥白名单阻止桌面调用 `remote.*`、Gateway 调用 `config.*`，同时保证桌面与 Core 对三级项目树、Agent 备注/目标和 provider-neutral AI 会话摘要使用同一数据结构。
- 首次升级会保留一份 `mission-control-state.pre-core-v0.4.json`，原有原子写入、最近有效备份和损坏文件保护继续生效。
- 当前自动扫描写入本机 SQLite 任务账本时，只保存 Agent 名称、类型、状态和固定公开摘要，不写入终端输出、命令、工作路径、进程参数、tmux 名称或模型推理。为精确恢复意外退出的 AI CLI，私有 recovery 表会额外保存 Agent ID、provider、经过验证的会话 UUID 与观察时间；周期扫描和每次点击/载入 Agent 都会刷新这项绑定。会话 ID 只作为只读卡片字段发送给拥有该 Agent“查看”权限的已配对手机，不写入 Supabase 或云端账本。
- Settings 可直接查看 Core 连接、版本、协议和 Unix-only 本地模式声明；底部状态栏会显示连接、重连、离线或版本不匹配。正式安装包的 Core 零 TCP 监听与双 Socket 白名单由发布验收独立检查。
- Settings 新增 **Mobile Remote**：明确区分管理员未配置、未登录、待验证、secure storage 不可用、已禁用、启动中、可用和降级状态；未配置时不会伪造注册、启用或配对成功。
- `mobile/android` 提供 Pixel 6 尺寸竖屏优先、兼容可安装 Android APK 的华为/鸿蒙设备的原生客户端：可浏览大类 → Project → Agent，查看与桌面一致的 Agent 卡片；完整介绍卡可修改 Agent 名称与终端显示名称，也可仅从 Agent Console 移除管理记录而不结束 tmux/CLI 或删除 provider 历史。单窗格 tmux 可实时查看/输入。左上角按钮、系统返回键和左边缘右滑遵循“历史/实时终端 → Agent 完整介绍页 → 最近常用首页”的统一层级；在最近首页继续返回才展开工作站目录。手势会排除纵向滚动、短距离触摸、长按选文和多指操作。独立“历史”页从 Core 验证的 Codex、Claude 或 Antigravity 本地历史按最多 512 KiB 的片段双向分页；Codex 分叉会沿精确 `history_base` 父链读取，Antigravity 派生 JSONL 缺失时可只读官方 trajectory DB。历史可从最新向前或从最早向后读取，并能只显示用户命令；还可在用户输入和 CLI 回复中按关键词搜索并用黄色背景标出所有命中。空工具或未命中片段会有限自动跳过，长回复会返回包含命中词的有界片段，不会一次载入巨型记录。实时 CLI 输入区按 `Tab`、`Enter`、锁定 Ctrl、`/status`、`/fork`、`Esc` 排列，Esc 位于最右侧；单行输入框继续支持快速发送，旁边的 `≡` 可打开带原生复制、粘贴和换行能力的全屏编辑器，并用底部中央按钮把整个多行提示作为一次 tmux bracketed paste 提交。Agent 新完成任务时，手机会播放系统通知铃声，并在左上角显示约 4 秒的 Steam 成就式“某某某已回复”小卡片，不再弹出整条系统横幅；切到其他 App 后继续显示该卡片需要用户可选开启“显示在其他应用上层”，不授权仍保留后台铃声和通知栏记录。设备签名事件流由 Android 后台前台服务续接，首次状态静默建基线并按任务版本去重，顶部铃铛可随时关闭。实时画面在新文本完成布局后才按新高度锁定底部。未使用 tmux 的 Codex、Claude、Gemini 与 Antigravity CLI 也可在验证原进程、PTY 和 X11 窗口后输入；为避免换行被解释为多次命令，其直接窗口控制仍限制为单行。tmux 会话使用强制精确名称定位；AI CLI 离线后可从卡片恢复已保存会话，Core 验证出新的 PID、pane 与 task 后手机自动跟随。连接继续复用 VPS HTTPS + autossh 反向转发，不依赖 Tailscale。
- 桌面端的 Project 页与手机端顶栏都可直接新建 Agent：选择 Codex、Claude、Gemini 或 Antigravity，填写 Project、名称、运行文件夹、目标与备注，Core 会在独立 tmux 中启动固定 CLI。也可填写经过所选 provider 本地验证、且未被其他 Agent 占用的 Codex UUID、Claude session ID 或 Antigravity conversation ID，直接用官方固定恢复命令接回旧会话；Gemini 不与 Antigravity 混用 ID。tmux 名可手动指定，也可由 Core 自动避开已配置和正在运行的同名会话；远程请求不接受任意 shell 命令，并使用签名、限流与持久幂等保护避免网络重试重复创建。
- 手机控制只使用经过逐字段审查的 DTO 与逐 Agent 可撤销权限，不向 Gateway 提供任意 RPC、进程参数、tmux 名称、Token 或模型推理。受管 Agent 默认向本人已激活手机开放全部能力，用户可随时手动关闭某项；拥有“查看”权限的手机可读取 Agent 的工作路径、目标、备注、三段会话摘要、当前确认 PID、显示名称与只读 provider 会话 ID，并可修改名称或仅移除受管记录。管理接口不能修改 tmux 名、启动命令和进程目标，删除也不会结束进程。活动的安全绑定 tmux Agent 还可读取最多 16 KiB 的瞬时终端画面并输入命令。这些卡片字段通过签名 HTTPS 即时返回，不写入 Supabase 或远程任务账本。
- 独立 Gateway 用户服务只能访问 loopback 与 Gateway Core Socket；autossh 服务使用专用 ED25519 key、严格 host-key pinning，把 `127.0.0.1` 端口反向映射到 VPS 的另一个 `127.0.0.1` 端口。公网入口只能是 Caddy/Nginx HTTPS 443。
- deb 安装包提供 `agent-console-remote` 管理命令；`validate/install/render/doctor/uninstall` 默认不连接 VPS，只有显式 `doctor --network` 和 systemd 的 `tunnel-run` 会访问网络。
- Settings 内置应用更新中心：自动或手动检查新版，显示更新说明与下载进度，下载完成后可直接重启并安装。
- AppImage 与 deb 都支持应用内更新；AppImage 直接自我替换，deb 安装时由 Linux 弹出系统授权窗口。
- 主分支中的版本号升级并配套更新发布说明后，GitHub 会自动测试、打包并发布 AppImage、deb 与更新元数据；已发布版本不会被新代码覆盖。
- Settings → General 可在简体中文与 English 之间即时切换；首次安装会跟随系统语言，原有安装升级后会保留全部 Project、Agent、主题、字号和 tmux Session。
- 默认采用象牙白、海军蓝、金色的明亮高对比主题。
- Settings 可将整个界面字号从 5 px 调到 50 px；默认 25 px，调节时实时预览并自动保存。
- 高分屏缩放由 Electron 原生处理，避免整页 CSS 缩放造成浮层与鼠标命中位置短暂错位。
- 内置 19 套完整主题，包括 VS Code 深色/浅色、纯黑白、中国青花、日本和纸、包豪斯、瑞士现代、装饰艺术、北欧峡湾、地中海、Solarpunk 与 Cyber Tokyo 等方向。
- 左侧按“大类 → Project → Agent”三级树紧凑组织，Project 与 Agent 名称使用 1.5 倍行高；三层都可拖动排序，Project 可连同所有 Agent 跨大类移动，Agent 也可跨 Project 移动。旧配置会自动归入默认“工作区”大类。
- Project 编辑入口始终可达：选中后左侧显示铅笔按钮，Dashboard 顶部和每个 Project 区块都有 **Edit Project**，也可双击 Project 名称编辑。
- Project/Agent/Settings 编辑期间会暂存最新一次后台扫描，关闭编辑器后再刷新 Dashboard；编辑表单不会被实时扫描打断。
- 删除 Agent 或空 Project 时使用应用内二段式确认，不再调用会导致 Linux/Electron 焦点异常的系统确认框。
- 配置保存严格排队并采用原子写入；主文件损坏时优先恢复最近一次有效备份，并保留损坏文件供排查。
- 首页显示全部 Project 和 Agent，不默认显示终端。
- Codex、Claude Code、Gemini 与 Antigravity CLI Agent 共用固定尺寸卡片，显示所属 Project 与名称、目标、编辑/删除、创建时间、运行文件夹、当前扫描确认的 PID、对应的 provider 会话 ID、首条和最近用户命令各前 50 字、最近完成回复后 50 字、备注、当前状态与聚焦按钮；卡片网格随主面板宽度自动换列，标准宽度下每排四个。卡片标题和左侧目录树使用 provider Logo 区分来源：Codex 显示 OpenAI/ChatGPT 标识、Claude 显示 Anthropic/Claude 标识、Gemini/Antigravity 显示 Google Gemini 标识；Agent 标记色仍跟随所属 Project。
- 每个 Agent 都可手动填写备注与目标。Codex 当前会话存在 `/goal` 时，卡片会读取真实会话目标并优先于手动目标显示；Claude 与 Antigravity 没有兼容的实时 `/goal` 来源时使用手动目标。目标位于名称右侧并继承 Project 颜色。
- 三类 AI CLI 的当前状态优先读取各自真实本机会话，而不是只看瞬时 CPU：Codex 使用 rollout 生命周期；Claude 使用 JSONL 消息的 turn 结束信号；Antigravity 使用当前 `agy` 的 presence lock、conversation transcript 与 `not_fully_idle` 状态。等待模型、工具或子进程时不会因为进程睡眠而直接误判为“空闲”。
- 自动发现只列出尚未纳入管理且拥有交互 TTY 的 Codex（`codex`）、Claude Code（`claude`）、Gemini CLI（`gemini`）与 Antigravity（`agy`）主进程，包括 tmux pane；普通终端、编辑器、后端服务、Docker、Antigravity 桌面渲染器和 language server 不会进入列表。
- 发现界面会提取中英文特征关键词，可直接聚焦所选进程的准确窗口并在当前屏幕中央调整为宽、高各 3/5；tmux 已有客户端时聚焦最早的原始窗口，Session 已 detached 时则新开一个精确 attachment；也可多选后一次加入同一个 Project。
- 会话摘要只在本机 Core 内存中生成：Codex 会把 tmux pane 的真实 CLI 根进程与它启动的 MCP/Node 辅助进程、subagent rollout 分开，并从精确参数、根 rollout 或本机 thread 索引定位会话；Claude 默认读取 `~/.claude/projects`（也支持进程自己的 `CLAUDE_CONFIG_DIR`），Antigravity 读取 `~/.gemini/antigravity-cli`，派生 transcript 缺失时只读官方 trajectory DB。已保存会话离线后也可从 provider 本机历史补全卡片摘要。原始 transcript 不写入 Agent Console 配置，也不会进入手机端投影；只读会话 ID 可显示在授权卡片中，恢复绑定仍仅持久保存在本机私有账本。
- 单击左侧 Agent 名称会直接聚焦准确窗口，并在当前显示器中央调整为宽、高各占工作区 3/5；卡片底部的 **Focus** 保留普通聚焦行为。
- 支持 GNOME Terminal、Kitty、Ghostty、Konsole、XFCE Terminal 和系统默认终端。
- 使用 tmux 时，关闭终端窗口不会停止 Agent；再次点击卡片上的 **Focus** 或左侧 Agent 名称会重新连接同一个 Session。如果 AI CLI 已退出但 tmux 只剩单个空 shell，程序会在原 pane 中恢复，而不会把空 shell 当成正常 Agent。如果整个 tmux Session 被误关，Agent Console 优先使用已验证 ID；旧版尚未保存 ID 时，会从 Codex 本机 thread 索引或 Claude/Antigravity 历史中结合 Agent 名称、工作目录和首次观察时间寻找唯一可信会话。仍无法唯一确定时，Codex/Claude 会打开官方历史选择器供用户确认，不使用 `--last` 自动猜测。
- Restore workspace 可恢复 Project 中配置为自动启动的 Agent；新建或导入的 Agent 默认勾选此选项。
- 所有 Project 与 Agent 配置保存在本机，不上传服务器。

## 最省心的安装方法（Linux Mint）

### 第一步：打开这个文件夹

在 Linux Mint 的文件管理器中进入 `agent-console` 文件夹，在空白处右键，选择“在终端中打开”。

### 第二步：检查电脑环境

在终端中复制并执行：

```bash
./scripts/check-system.sh
```

如果你是从源码运行，且它提示缺少 `tmux`、`wmctrl`、`xdotool` 或 GNOME Terminal，再执行：

```bash
sudo apt update
sudo apt install -y tmux wmctrl xdotool gnome-terminal
```

其中：

- `tmux` 让 Agent 在终端窗口关闭后继续工作。
- `wmctrl` 让 Agent Console 找到、聚焦和关闭已有终端窗口。
- `xdotool` 让手机在 Mint 的 X11 桌面上向经过精确验证的非 tmux CLI 窗口输入。
- GNOME Terminal 是 Linux Mint 上最省心的外部终端选择；如果你已经使用 Kitty 或 Ghostty，也可以不装它。

正式 deb 安装包会自动安装 `wmctrl` 与 `xdotool`，不需要再单独执行这条命令。

### 第三步：第一次运行

依次执行：

```bash
npm install
npm run dev
```

稍等片刻，Agent Console 桌面窗口会自动打开。

### 第四步：制作可以双击安装的版本

确认程序运行正常后，执行：

```bash
./scripts/build-linux.sh
```

完成后，安装包在 `release` 文件夹中：

- `.AppImage`：不需要安装，赋予执行权限后即可双击运行。
- `Agent-Console-<版本号>-x86_64.deb`：适用于常见的 Intel/AMD 64 位电脑，可以像普通 Linux 安装包一样双击安装。
- `Agent-Console-<版本号>-amd64.deb`：同一个安装包的 Debian 标准命名版本，与 `x86_64.deb` 逐字节完全一致。

两份 `.deb` 不需要都下载；如果你不熟悉 Linux 的架构名称，直接选择文件名带 `x86_64` 的一份即可。包内仍使用 Debian 规定的 `amd64` 架构标记，以保证系统安装和应用内更新正常工作。

## 第一次使用

1. 点击左下角齿轮进入 **Settings → General**，选择简体中文或 English，再把字号和主题调到舒服的状态。
2. 点击右上角 **Discover**。
3. 根据进程的中英文关键词和 CODEX / CLAUDE / ANTIGRAVITY 分类识别 AI CLI 任务；需要时点击 **Focus**，把该进程的真实终端窗口直接聚焦到屏幕中央。
4. 勾选一个或多个进程，选择目标 Project，再点击 **Add selected**。
5. 回到 Dashboard，点击卡片底部 **Focus**，或单击左侧 Agent 名称并将窗口居中显示。

要修改 Project 名称、图标或颜色，可点击 Project 页面右上角的 **Edit Project**。左侧当前 Project 旁边也会常驻一个金色铅笔按钮。

要建立一个以后可以自动恢复的 AI CLI Agent：

1. 在目标 Project 中点击 **Add Agent**。
2. 选择 Codex、Claude、Gemini 或 Antigravity，再填写名称和工作目录；目标与备注可选。
3. 要接回旧会话，可填写所选厂商的恢复 UUID；留空就是新会话。Core 会先验证本地 provider 数据和占用关系。
4. tmux 名默认由 Core 自动分配；如果需要固定名称，勾选手动输入后填写如 `product-roadmap-codex`。
5. **Include in workspace restore** 默认已勾选；如果不希望恢复时打开它，再手动取消。
6. 点击 **Create and start**，Core 会保存 Agent 并立即在独立 tmux 中启动或恢复所选 CLI。手机端可点击顶栏的 **＋ 新建**，也可打开左侧目录后点击 **＋ 在 tmux 中新建 Agent**，执行同样操作。

实机长期使用中确认过的隐性缺陷、根因、修复版本、仍需关注的运行风险和发布前回归场景统一记录在 [实机使用缺陷与回归清单](docs/REAL-WORLD-BUG-REGISTER-ZH.md)。这里不记录真实 Agent 名称、会话 UUID、域名、凭据或命令内容。

## 以后怎样更新

v0.3.0 是加入应用内更新功能的第一个版本，因此从 v0.2.2 升到 v0.3.0 仍需最后手动安装一次。

从 v0.3.0 开始：

1. Agent Console 启动约 15 秒后会自动检查一次更新，之后每 6 小时检查一次。
2. 有新版时，右上角更新按钮和底部版本号会出现提示。
3. 点击左下角齿轮进入 **Settings → Application updates**。
4. 点击 **Download update**，可以看到百分比、速度和文件大小。
5. 下载完成后点击 **Restart and update**。
6. AppImage 会自动替换并重新打开；deb 可能弹出 Linux 系统密码窗口，确认后即可完成。

更新只替换应用程序与本机 Core，不会删除 `~/.config/agent-console/mission-control-state.json`，因此 Project、Agent、字号和主题都会保留。每次成功保存还会维护一个 `mission-control-state.json.bak` 作为最近有效备份；首次启用 Core 还会额外保留一次升级前快照。

## 状态是怎样判断的

| 状态 | 含义 |
| --- | --- |
| Running | 程序正在运行或持续提供服务 |
| Thinking | AI CLI 最近有活动，或输出中显示正在分析、搜索、生成 |
| Waiting | 输出显示正在等待用户输入、确认或审批 |
| Idle | 进程存在，但当前活动很低 |
| Finished | 最后一段输出明确显示任务完成 |
| Error | 进程异常，或最后输出包含明确的 fatal / panic / traceback |
| Offline | 没有找到与该 Agent 匹配的进程 |

tmux Agent 的最后输出可直接读取。其他程序若要显示准确的最后一句输出，可在 Agent 编辑窗口中填写 Log file。

## “不会重复打开终端”的边界

Agent Console 会为每个 Agent ID 生成独立的终端窗口身份，再通过窗口 ID 精确聚焦；即使两个 Agent 的名称和可见标题相同，也不会互相串台。它会依次从进程的 stdin、stdout、stderr 与内核控制 TTY 中寻找真实交互终端，因此也支持 Antigravity 将输出重定向到日志文件的运行方式。已建立的精确窗口 ID 会被缓存，CLI 快速重写窗口标题时也会重新写入身份并重试。对于正在运行但仍无法准确定位窗口的 PID，它会停止操作并提示，而不会贸然重复启动一份进程。

发现界面的 **Focus** 会先通过所选进程自己的 TTY 写入一次性唯一窗口身份，再按精确身份恢复、居中和激活窗口。它不会用共享的 GNOME Terminal 服务 PID 或模糊标题猜测窗口；无法建立准确关联时会明确报错，并停止操作。

Claude 会优先使用进程打开的 transcript 或 `--session-id` / `--resume` 参数建立准确关联；普通 `claude` 会话只在该工作目录恰好有一个运行中的 Claude CLI 时使用最近会话作为保守回退。如果同一目录同时运行多个无法区分 session ID 的 Claude CLI，Agent Console 仍会发现、导入、监控并聚焦这些进程，但会暂时留空会话摘要，避免把另一会话的命令显示到错误卡片。

为了获得最稳定、可回滚查看的实时画面，建议长期运行的 Agent 都使用 tmux。正式 deb 会自动安装窗口聚焦与直接输入组件；从源码运行或使用 AppImage 时，需要系统已有 `wmctrl` 与 `xdotool`。

界面中的 OpenAI、ChatGPT、Anthropic、Claude、Google 与 Gemini 标识仅用于辨认兼容的本地 CLI；相关商标归各自所有者所有，不表示这些公司对 Agent Console 的赞助或背书。

## 手机遥控的启用边界

Mobile Remote 默认保持 `AGENT_CONSOLE_REMOTE_ARMED=0`。管理员必须另外准备真实 Supabase 项目、DNS/证书、VPS、防火墙策略与专用 SSH key；仓库和安装包不会携带真实 host、私钥、service-role key 或已配置的 `remote.env`。

Gateway 不是通用终端，也不提供任意 Core request。公开端只能查看逐 Agent 授权的数据。Codex app-server 结构化任务继续使用结构化 message/interrupt/approval；tmux 兼容任务只有在单窗格、AI CLI 为真实前台进程且 PID/启动时间在操作前后均匹配时，才允许读取有限终端画面、粘贴输入或发送 Ctrl+C。非 tmux 的 Codex、Claude、Gemini/Antigravity 只在原 PID/启动时间、命令行、PTY、工作目录和唯一 X11 窗口全部匹配时允许单行输入或 Ctrl+C，并明确只显示状态/会话摘要而不声称捕获了终端回滚。Wayland、普通终端和无法建立唯一绑定的进程始终只读。详细部署与验收见 [docs/REMOTE-DEPLOYMENT.md](docs/REMOTE-DEPLOYMENT.md)。

Agent 一旦通过新建、发现后加入或配置导入进入管理范围，Core 会把缺失的查看、消息、Interrupt 与审批授权自动补齐给全部已激活的本人配对手机；新手机激活时也会取得当前全部受管 Agent。用户在电脑端手动关闭任一权限后会留下明确记录，后台扫描和后续新增不会重新打开。尚未加入 Project 的发现候选不属于受管 Agent，也不会同步到手机。

## 开发命令

手机遥控的管理员部署、安全边界、`remote.env`、Gateway/autossh 用户服务与 VPS 443 模板见 [docs/REMOTE-DEPLOYMENT.md](docs/REMOTE-DEPLOYMENT.md)。第一次配置可直接跟随中文逐步指南 [docs/MOBILE-REMOTE-SETUP-ZH.md](docs/MOBILE-REMOTE-SETUP-ZH.md)。未配置时桌面端不会伪造注册或配对成功状态。

```bash
npm run typecheck       # TypeScript 检查
npm test                # 自动测试
npm run build           # 生产构建
npm run test:project-edit-visual # 真实删除 Agent 后立即编辑 Project，并跨扫描/缩放反复输入的回归检查
npm run dev             # 开发运行
npm run package:linux   # 生成 AppImage 与 deb
npm run release:linux   # 发布前本地验收，并生成 AppImage、amd64 deb 与 x86_64 deb
```

正式 GitHub Release 统一由主分支的发布工作流创建，避免手工发布时漏传安装包、校验文件或更新元数据。

主要结构：

```text
core/                   常驻本机 Core、状态写入、扫描、任务账本、Unix Socket 协议
electron/               桌面窗口、GUI 终端适配、Core 客户端、应用更新
gateway/                仅绑定 127.0.0.1 的 Mobile Remote HTTP 边界
shared/                 主进程与界面共用的数据类型
src/                    React Dashboard
tests/                  状态判断、进程解析、配置修复测试
resources/remote/       remote.env 示例、CLI、systemd、autossh 与 VPS 443 模板
```

## 本机数据与安全

- Electron 界面启用 `contextIsolation`，不直接获得 Node.js 或系统命令权限。
- 界面只能调用预先定义的操作：读取状态、保存配置、刷新、打开/聚焦/关闭终端、恢复 Project，以及检查、下载和安装受信任的正式更新。
- Core 只接受经过版本握手和方法白名单验证的本机 RPC；单条消息限制为 1 MiB，并限制单个连接的请求速率与并发数。
- Core 的两个 Unix Socket 只允许当前 Linux 用户访问且方法白名单互斥。启用手机遥控后，独立 Gateway 也只能监听 `127.0.0.1` 的管理员指定高位端口；Core 仍保持零 TCP。VPS 反向端口同样只绑定 `127.0.0.1`，不能加入公网防火墙规则。
- `systemd --user` 服务启用 `NoNewPrivileges`；需要 `sudo` 或 `pkexec` 的维护工作应在 Agent Console 之外手动执行，不把 Core 当作提权入口。
- 取得同一 Linux 账号权限的恶意程序本来就能读取该账号文件并控制其进程；Unix Socket 不把同一账号内部当作额外安全边界。远程侧仍需 Supabase 身份、现场 QR/SAS 配对、设备公钥、撤销、nonce/replay 防护和 Gateway 授权共同成立。
- 应用启动后约 15 秒检查 GitHub Releases，之后每 6 小时检查一次；只读取版本与安装包信息，不上传 Project 或 Agent 数据。
- 更新包通过 HTTPS 下载，并按发布元数据中的 SHA-512 检查下载完整性；检查通过后才会出现安装按钮。
- 配置通常保存在 `~/.config/agent-console/mission-control-state.json`；Core 的本机任务账本保存在同目录的 `console-core.sqlite`。
- “Close window”只关闭终端窗口；使用 tmux 时不会停止里面的任务。
