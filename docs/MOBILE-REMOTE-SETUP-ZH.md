# Agent Console 手机遥控：从零开始完整配置指南

本文写给不熟悉网络配置的用户。请严格按顺序操作，不要跳步。

最终连接路径如下：

```text
Pixel 6 或华为/鸿蒙安卓兼容手机上的 Agent Console App
        ↓ 公网 HTTPS 443
你的 VPS（域名、免费证书、Nginx）
        ↓ VPS 内部回环端口 43128
autossh 专用反向隧道
        ↓ Mint 本机回环端口 43127
Agent Console Gateway → Agent Console Core → tmux 或已验证 X11 终端中的 AI CLI
```

这套配置：

- 不使用 Tailscale；
- 不修改 Mint 的 Tunnel DNS；
- 不公开 Mint 的任何端口；
- 不把 VPS 的 `43128` 端口开放到公网；
- 不把 CLI 终端内容保存到 Supabase；
- 只允许经过电脑确认、并获得逐 Agent 权限的手机访问。

## 0. 开始前准备

请准备：

1. 当前这台 Linux Mint 电脑；
2. 能以管理员身份 SSH 登录的 VPS；
3. 一个自己可以管理 DNS 的域名；
4. 一个常用邮箱；
5. Pixel 6 或可安装 Android APK 的华为/鸿蒙手机，以及已经生成的 APK；
6. 大约 30～60 分钟。

### 0.1 先填写这张信息表

请把下面内容复制到自己的临时记事本中填写。不要把密码或密钥发到公开场合。

```text
远程子域名：例如 agentconsole.example.com
VPS 公网 IPv4：
VPS 当前管理员账号：例如 root、ubuntu
VPS SSH 地址：通常是 VPS 公网 IP 或原有 SSH 域名
VPS SSH 端口：通常是 22，以实际配置为准
VPS 当前网页服务：Nginx / Caddy / Apache / 没有 / 不知道
Supabase Project URL：稍后取得
Supabase Publishable key：稍后取得
Supabase 登录邮箱：
```

以下示例统一使用：

```text
远程子域名 = agentconsole.example.com
Mint 本地 Gateway 端口 = 43127
VPS 内部转发端口 = 43128
VPS 专用隧道账号 = agent-console-tunnel
```

其中域名只是例子，必须替换成你自己的真实域名。`43127` 和 `43128` 已避开本项目及现有远程工作站所使用的端口。

## 1. 安装最新版电脑端

### 1.1 备份现有 Agent Console 数据

关闭 Agent Console 窗口，然后在 Mint 终端逐行执行：

```bash
mkdir -p /home/zlj/agent-console-backups
cp -a /home/zlj/.config/agent-console/mission-control-state.json /home/zlj/agent-console-backups/mission-control-state-before-0.6.27.json
cp -a /home/zlj/.config/agent-console/mission-control-state.json.bak /home/zlj/agent-console-backups/mission-control-state-before-0.6.27.json.bak
```

如果第二条 `cp` 提示某个文件不存在，可以忽略。不要删除 `/home/zlj/.config/agent-console`。

### 1.2 安装 deb

在 Mint 终端执行：

```bash
sudo apt install /home/zlj/workspace/projects/agent-console/release/Agent-Console-0.6.27-x86_64.deb
```

输入 Mint 登录密码时，终端不会显示星号，这是正常现象。安装完成后执行：

```bash
systemctl --user restart agent-console-core.service
dpkg-query -W -f='${Version}\n' agent-console
agent-console-remote help
```

正确结果：

- 版本显示 `0.6.27`；
- `agent-console-remote help` 显示 `validate / install / render / doctor / uninstall`；
- 从开始菜单打开 Agent Console 后，原有大类、Project、Agent 仍然存在；
- “设置”中出现“手机遥控”。

如果原有数据没有出现，请立即停止，不要创建新 Project，先恢复上面的备份。

## 2. 准备域名

### 2.1 已有域名

在域名注册商或 Cloudflare 的 DNS 管理页面新增一条记录：

```text
记录类型：A
名称：agentconsole
内容/目标：你的 VPS 公网 IPv4
TTL：自动
代理状态：仅 DNS / DNS only
```

假设主域名是 `example.com`，最终得到：

```text
agentconsole.example.com
```

如果使用 Cloudflare，先把云朵设成灰色的“仅 DNS”，不要启用橙色代理。等全部功能验收完成后，再单独评估 CDN/WAF。

不要添加错误的 AAAA 记录。如果 VPS 没有配置 IPv6，就不要为这个子域名添加 AAAA。

### 2.2 没有域名

先在任意正规域名注册商购买一个普通域名。证书不需要购买；后面使用 Let’s Encrypt 免费证书。

购买后只需要按 2.1 新增一个子域名，不会影响主域名或现有网站。

### 2.3 验证 DNS

等待几分钟后，在 Mint 终端执行。先把引号中的域名换成自己的：

```bash
REMOTE_DOMAIN='agentconsole.example.com'
getent ahostsv4 "$REMOTE_DOMAIN"
```

正确结果：输出中出现 VPS 的公网 IPv4。

如果没有输出或 IP 不对，不要继续。DNS 传播偶尔需要更久；先检查 A 记录的名称和 IP。

## 3. 创建 Supabase 项目

Supabase 在这里仅负责“这是哪个账号、哪台已配对手机、每个 Agent 有什么权限”。实时终端画面仍通过 VPS 直接到 Mint。

### 3.1 新建项目

1. 打开 [Supabase Dashboard](https://supabase.com/dashboard) 并登录；
2. 点击 **New project**；
3. 项目名可以填写 `agent-console-remote`；
4. 生成一个强数据库密码并保存在密码管理器中；程序本身不会使用这个数据库密码；
5. 选择离自己较近的区域；
6. 等待项目创建完成。

### 3.2 创建数据库表和权限策略

1. 在 Supabase 左侧点击 **SQL Editor**；
2. 点击 **New query**；
3. 在 Mint 上打开下面这个文件：

   [001_agent_console_remote_control.sql](../supabase/migrations/001_agent_console_remote_control.sql)

   也可以执行：

   ```bash
   xed /home/zlj/workspace/projects/agent-console/supabase/migrations/001_agent_console_remote_control.sql
   ```

4. 复制文件的全部内容，粘贴进 Supabase SQL Editor；
5. 点击 **Run**；
6. 页面显示成功且没有红色错误才可继续。

该 SQL 会开启 Row Level Security，使登录用户只能访问自己的工作站和设备记录。

### 3.3 配置邮箱登录与回调

1. 打开 **Authentication → Providers → Email**；
2. 保持 Email 登录启用；
3. 建议保持 **Confirm email** 启用；
4. 打开 **Authentication → URL Configuration**；
5. 将 **Site URL** 设置为：

   ```text
   agent-console://auth/callback
   ```

6. 在 **Redirect URLs** 中加入完全相同的一条：

   ```text
   agent-console://auth/callback
   ```

不要把公网 HTTPS 域名和这个 `agent-console://` 回调地址混为一谈。前者供手机连接 VPS，后者只让验证邮件重新打开电脑端 Agent Console。

### 3.4 复制两个公开参数

在 Supabase 项目中打开 **Settings → API Keys**（部分新版界面也可从 **Connect** 对话框进入），记录：

```text
Project URL：https://项目编号.supabase.co
Publishable key：以 sb_publishable_ 开头
```

旧项目没有 publishable key 时，也可以使用标为 `anon` 的公开 key。

绝对不要使用：

- `sb_secret_...`；
- `service_role`；
- 数据库密码；
- 数据库连接字符串。

Supabase 官方说明中，publishable/anon key 适用于手机与桌面客户端，而 secret/service-role key 会绕过 Row Level Security，不能放进本程序配置：[Supabase API keys](https://supabase.com/docs/guides/getting-started/api-keys)。

## 4. 检查 VPS 当前网页服务

用原有方式 SSH 登录 VPS。下面命令必须在 VPS 中执行，不是在 Mint 本机执行：

```bash
sudo systemctl is-active nginx caddy apache2
sudo ss -ltnp | grep -E ':(80|443)[[:space:]]'
```

判断方法：

- 如果显示 `nginx` 为 active：继续使用 Nginx；
- 如果三个服务都是 inactive/unknown，并且 80、443 没有监听：按第 5 节安装 Nginx；
- 如果 Caddy、Apache 或其他程序已经占用 80/443：先停止操作。不要直接安装 Nginx，也不要停止现有网站。需要根据现有配置单独合并；
- 如果 VPS 云厂商还有“安全组/网络防火墙”，需要允许公网 TCP 80 和 443。现有 SSH 端口必须继续保留。

## 5. 在 VPS 安装 Nginx 和免费 HTTPS 证书

只有第 4 节确认没有冲突，才能执行本节。

### 5.1 安装工具

在 VPS 执行：

```bash
sudo apt update
sudo apt install -y nginx certbot python3-certbot-nginx
sudo systemctl enable --now nginx
```

如果 VPS 启用了 UFW：

```bash
sudo ufw status
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
```

如果 `ufw status` 显示 inactive，不需要执行 `ufw enable`。云厂商的安全组要在云厂商网页中设置，UFW 不能代替它。

### 5.2 申请证书

在 VPS 中设置真实域名和邮箱，然后执行：

```bash
REMOTE_DOMAIN='agentconsole.example.com'
CERT_EMAIL='你的常用邮箱@example.com'
sudo certbot certonly --nginx -d "$REMOTE_DOMAIN" --email "$CERT_EMAIL" --agree-tos --no-eff-email
```

正确结果：Certbot 显示证书已保存到类似以下目录：

```text
/etc/letsencrypt/live/agentconsole.example.com/fullchain.pem
```

验证自动续期：

```bash
sudo certbot renew --dry-run
```

必须看到成功。Certbot 官方文档说明，Nginx 插件可申请证书，并由系统定时任务自动续期：[Certbot documentation](https://eff-certbot.readthedocs.io/)。

如果证书申请失败，最常见原因是：DNS 还没指向这台 VPS、80 端口没开放、或其他网页服务占用了 80 端口。不要使用自签名证书代替；Android 正式版不会信任它。

## 6. 在 Mint 创建专用 SSH 隧道密钥

回到 Mint 终端执行：

```bash
install -d -m 0700 /home/zlj/.config/agent-console/remote/ssh
if [ -e /home/zlj/.config/agent-console/remote/ssh/id_ed25519 ]; then
  echo '停止：同名密钥已经存在，不要覆盖。'
else
  ssh-keygen -t ed25519 -N '' -C 'agent-console-remote' -f /home/zlj/.config/agent-console/remote/ssh/id_ed25519
  chmod 0600 /home/zlj/.config/agent-console/remote/ssh/id_ed25519
  chmod 0644 /home/zlj/.config/agent-console/remote/ssh/id_ed25519.pub
  echo '完成：已创建 Agent Console 专用密钥。'
fi
```

如果输出“停止”，不要继续生成或覆盖密钥，先确认现有文件是不是之前创建的 Agent Console 专用密钥。

这把密钥只用于 Agent Console 的反向转发，不要复用个人 SSH 密钥。

## 7. 固定并验证 VPS 主机密钥

### 7.1 在 VPS 查看真实指纹

通过原有可信 SSH 连接登录 VPS，在 VPS 执行：

```bash
sudo ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub -E sha256
```

把输出中的 `SHA256:...` 完整记录下来，稍后填入 `remote.env`。

### 7.2 在 Mint 获取同一把主机公钥

回到 Mint，替换以下三个值：

```bash
VPS_HOST='你的VPS地址或IP'
VPS_SSH_PORT='22'
ssh-keyscan -p "$VPS_SSH_PORT" -t ed25519 "$VPS_HOST" > /home/zlj/.config/agent-console/remote/ssh/known_hosts
chmod 0600 /home/zlj/.config/agent-console/remote/ssh/known_hosts
ssh-keygen -lf /home/zlj/.config/agent-console/remote/ssh/known_hosts -E sha256
```

这里显示的 `SHA256:...` 必须和 7.1 在 VPS 本机看到的完全一致。不同就立即停止，不能继续。

## 8. 创建 Mint 的 Mobile Remote 配置

先复制程序自带模板：

```bash
install -d -m 0700 /home/zlj/.config/agent-console/remote
install -m 0600 '/opt/Agent Console/resources/remote/remote.env.example' /home/zlj/.config/agent-console/remote/remote.env
xed /home/zlj/.config/agent-console/remote/remote.env
```

将文件完整填写成下面的形式。只替换中文说明部分，不要增加空格，也不要加引号：

```dotenv
AGENT_CONSOLE_REMOTE_ARMED=0
AGENT_CONSOLE_SUPABASE_URL=https://你的项目编号.supabase.co
AGENT_CONSOLE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_你的公开key
AGENT_CONSOLE_PUBLIC_BASE_URL=https://agentconsole.你的域名
AGENT_CONSOLE_GATEWAY_LOCAL_HOST=127.0.0.1
AGENT_CONSOLE_GATEWAY_LOCAL_PORT=43127
AGENT_CONSOLE_GATEWAY_VPS_PORT=43128

AGENT_CONSOLE_VPS_HOST=你的VPS地址或IP
AGENT_CONSOLE_VPS_USER=agent-console-tunnel
AGENT_CONSOLE_VPS_SSH_PORT=你的真实SSH端口
AGENT_CONSOLE_VPS_HOST_ED25519_SHA256=SHA256:第7节核对过的指纹

AGENT_CONSOLE_SSH_KEY_PATH=/home/zlj/.config/agent-console/remote/ssh/id_ed25519
AGENT_CONSOLE_SSH_PUBLIC_KEY_PATH=/home/zlj/.config/agent-console/remote/ssh/id_ed25519.pub
AGENT_CONSOLE_SSH_KNOWN_HOSTS_PATH=/home/zlj/.config/agent-console/remote/ssh/known_hosts
AGENT_CONSOLE_VPS_PROXY=nginx
```

保存后执行：

```bash
chmod 0600 /home/zlj/.config/agent-console/remote/remote.env
agent-console-remote validate --env-file /home/zlj/.config/agent-console/remote/remote.env
```

正确结果类似：

```text
Configuration is valid (...; proxy nginx; armed no).
```

如果出现 `placeholder`、`invalid`、`missing`、`fingerprint` 等错误，按提示修改，不能跳过。

现在必须让新版桌面程序把 `remote.env` 加入长期 Core 服务。完全退出 Agent Console，再从 Mint 开始菜单重新打开一次，然后执行：

```bash
systemctl --user cat agent-console-core.service | grep '^EnvironmentFile='
```

正确结果应包含：

```text
EnvironmentFile=-/home/zlj/.config/agent-console/remote/remote.env
```

没有这行就不要继续。确认文件路径和权限后，再完整退出并重新打开 Agent Console。

## 9. 生成并安装 VPS 专用配置包

### 9.1 在 Mint 生成包

先确认目标目录不存在：

```bash
if [ -e /home/zlj/agent-console-vps-bundle ]; then
  echo '停止：目标目录已经存在，请先将它改名保存。'
else
  echo '可以继续：目标目录尚不存在。'
fi
```

只有看到“可以继续”才执行：

```bash
agent-console-remote render --env-file /home/zlj/.config/agent-console/remote/remote.env --output /home/zlj/agent-console-vps-bundle
find /home/zlj/agent-console-vps-bundle -maxdepth 1 -type f -printf '%f\n' | sort
```

应看到：

```text
agent-console.caddy
agent-console.nginx.conf
authorized_key
deployment.env
install.sh
uninstall.sh
```

这个目录不含 Supabase key、密码或 SSH 私钥，可以传到 VPS。

### 9.2 从 Mint 上传到 VPS

替换变量后执行：

```bash
VPS_HOST='你的VPS地址或IP'
VPS_SSH_PORT='22'
VPS_ADMIN='你当前能登录VPS的管理员账号'
scp -P "$VPS_SSH_PORT" -r /home/zlj/agent-console-vps-bundle "$VPS_ADMIN@$VPS_HOST:/tmp/"
```

### 9.3 在 VPS 安装

使用原有管理员账号 SSH 登录 VPS，然后执行：

```bash
cd /tmp/agent-console-vps-bundle
sudo ./install.sh --bundle /tmp/agent-console-vps-bundle
```

脚本会：

- 创建无登录 shell 的 `agent-console-tunnel` 专用用户；
- 只允许该密钥监听 VPS 的 `127.0.0.1:43128`；
- 禁止 shell、PTY、X11、正向转发和其他端口；
- 安装 Nginx 站点；
- 验证 SSH 和 Nginx 配置后才提交修改；
- 中途失败时自动回滚已修改文件。

正确结果后执行：

```bash
sudo nginx -t
sudo systemctl is-active nginx
sudo ss -ltnp | grep -E ':(443|43128)[[:space:]]'
```

此时 443 应在监听；因为 Mint 隧道还没启动，`43128` 暂时没有监听是正常的。

禁止在 UFW、云安全组或路由器中开放 `43128`。它只能由 SSH 在 VPS 的 `127.0.0.1` 上创建。

## 10. 安装并开启 Mint 服务

### 10.1 先以关闭状态安装服务

在 Mint 执行：

```bash
agent-console-remote install --env-file /home/zlj/.config/agent-console/remote/remote.env --app-executable '/opt/Agent Console/agent-console'
agent-console-remote doctor --env-file /home/zlj/.config/agent-console/remote/remote.env
```

由于 `AGENT_CONSOLE_REMOTE_ARMED=0`，Gateway 和 Tunnel 显示 warning/inactive 属于预期；配置、SSH key、known_hosts 必须是 PASS。

### 10.2 武装并启动

打开配置：

```bash
xed /home/zlj/.config/agent-console/remote/remote.env
```

只把第一行改为：

```dotenv
AGENT_CONSOLE_REMOTE_ARMED=1
```

保存后执行：

```bash
chmod 0600 /home/zlj/.config/agent-console/remote/remote.env
agent-console-remote install --env-file /home/zlj/.config/agent-console/remote/remote.env --app-executable '/opt/Agent Console/agent-console' --enable
systemctl --user status agent-console-core.service agent-console-gateway.service agent-console-tunnel.service --no-pager
agent-console-remote doctor --env-file /home/zlj/.config/agent-console/remote/remote.env --network
```

正确结果：

- 三个 systemd 服务均为 `active (running)`；
- Doctor 的 configuration、ssh-key、known-hosts、gateway-listener、两个 service、public-health 全部 PASS；
- Gateway 只监听 `127.0.0.1:43127`；
- Mint 不会新增公网监听端口。

还可以单独验证公网入口：

```bash
REMOTE_DOMAIN='agentconsole.example.com'
curl --fail --show-error "https://$REMOTE_DOMAIN/healthz"
```

应该返回 JSON 健康信息。如果是 `502 Bad Gateway`，说明 HTTPS 正常但 Mint 隧道或 Gateway 没连上；重点查看第 14 节日志。

## 11. 在电脑端创建远程账号

1. 重新打开 Agent Console；
2. 打开 **设置 → 手机遥控**；
3. 选择 **创建账号**；
4. 输入常用邮箱、显示名称和至少 8 位密码；
5. 打开收到的 Supabase 验证邮件；
6. 点击验证链接；
7. 浏览器询问是否打开 Agent Console 时选择允许；
8. 回到 **设置 → 手机遥控**；
9. 如果仍显示未验证，点击重新发送或退出后重新登录；
10. 点击 **开启手机遥控**；
11. 点击 **运行 Doctor**，所有项目应通过。

这个邮箱和密码稍后要在手机上输入。密码只交给 Supabase Auth，不会写入二维码。

如果界面显示“安全 Linux 存储不可用”，先锁屏再解锁一次，确认 Mint 登录钥匙串已经解锁，然后重启 Agent Console。不要改成明文保存密码。

## 12. 安装并配对 Android 手机（Pixel 6 / 华为鸿蒙兼容环境）

### 12.1 安装 APK

将下面文件传到手机：

[Agent-Console-Mobile-0.3.25-Android.apk](../release/mobile/Agent-Console-Mobile-0.3.25-Android.apk)

手机打开 APK。如果 Android 阻止安装：

1. 点击提示中的“设置”；
2. 只给当前文件管理器或浏览器开启“允许安装未知应用”；
3. 完成安装；
4. 安装后可以立刻关闭这项权限。

不需要 Root、USB 调试、无障碍权限、VPN 或修改 DNS。

### 12.2 配对

1. 电脑端进入 **设置 → 手机遥控**；
2. 点击 **添加手机**，电脑显示一个有效期五分钟的二维码；
3. 手机打开 Agent Console，点击 **扫描电脑端二维码**；首次使用时允许相机权限；
4. Android 0.3.9 的识别模型已打包在 APK 内，不需要手机安装或下载 Google Play services 扫码组件，Pixel 与华为/鸿蒙安卓兼容手机均可使用；
5. 如果设备相机仍不可用，在电脑二维码旁点击 **复制一次性配对内容**，把整段内容安全地传到自己的手机，在“或粘贴配对内容”输入框中粘贴并点击 **读取配对码**。不要手工抄写；这段内容包含一次性配对密钥，会与二维码同时在约五分钟后失效；
6. 手机输入第 11 节创建的同一个邮箱和密码；
7. 手机和电脑都会显示六位安全码；
8. 逐位确认两边完全相同；
9. 在电脑点击 **确认手机**；
10. 手机显示配对成功并进入 Agent 列表。

二维码超时就重新点击“添加手机”，不要重复使用旧二维码。

### 12.3 检查或手动限制 Agent 权限

新手机完成激活后，默认会看到当前全部受管 Agent，并取得全部功能权限。以后只要 Agent 通过电脑新建、手机新建、发现进程后加入或配置导入进入 Agent Console 的管理范围，也会自动同步给每台已激活手机，不需要逐个勾选。仅被发现但尚未加入 Project 的候选进程不会同步。

如果需要屏蔽某个 Agent 或部分功能，再到电脑端“Agent 权限”中手动取消：

```text
状态/事件：关闭后手机不再看到该 Agent 的卡片、详情和历史
消息：关闭后不能从手机输入命令、发送辅助键或恢复会话
Interrupt：关闭后不能从手机发送 Ctrl+C
Approve：关闭后不能从手机处理结构化审批
```

手动取消会留下明确的持久记录；后台扫描、Core 重启和以后新增 Agent 都不会把它自动重新打开。修改后下拉刷新或重新打开手机 App 即可看到结果。

## 13. 验证实际 CLI 画面和输入

“单窗格 tmux”仍是完整实时文字画面与输入的推荐方式。Codex、Claude、Gemini（`gemini`）或 Antigravity（`agy`）没有运行在 tmux 中时，只要 Mint 使用 X11，Core 能唯一验证原进程、PTY 和桌面终端窗口，也可以从手机发送单行输入或 Ctrl+C。非 tmux 模式不能安全读取终端模拟器的回滚文字，因此手机显示的是实时状态和 provider 会话摘要，不会伪装成完整窗口画面。普通终端、Wayland 窗口或无法唯一识别的目标仍保持只读。

### 13.1 直接从手机新建 Agent（推荐）

Android 0.3.25 有两个等价入口：

1. 在工作区首页右上角点击明确标注的 **＋ 新建**；或者点击左上角 **☰**，再点击目录顶部的 **＋ 在 tmux 中新建 Agent**；
2. 选择已有 Project，并选择 Codex、Claude、Gemini 或 Antigravity；
3. 填写 Agent 名称；运行文件夹、目标、备注可按需填写；
4. 如果要接回旧会话，在“恢复会话 UUID（可选）”中粘贴 Codex UUID、Claude session ID 或 Antigravity conversation ID；留空就是新会话。Gemini CLI 不使用 Antigravity conversation ID，因此选择 Gemini 时必须留空；
5. tmux 名默认由 Core 自动分配且不会与已有 Session 重名；如需固定名称，再勾选手动输入；
6. 点击 **创建并启动**。Core 会先在所选厂商的本地历史中验证 UUID，并确认它没有被另一个现存 Agent 占用；验证成功后才会建立独立 tmux Session、执行固定恢复命令并刷新手机列表。找不到、厂商不符或已被占用时不会创建任何 tmux。

Desktop/Core 0.6.17 及以上版本会让所选 AI CLI 通过 `exec` 直接成为 tmux pane 根进程，因此手机可在首次扫描后建立实时终端绑定。0.6.14～0.6.16 已创建的旧式 shell 包装会话也会在唯一 provider 子进程、PTY、Session 和前台进程组全部吻合时继续使用，不会因为升级被杀死或重建。

在手机 Agent 介绍卡的基础信息中，Android 0.3.4 及以上版本会在 PID 与运行文件夹之间显示“tmux 名称”。此名称只能由拥有该 Agent 查看权限的已配对设备读取；手机的控制接口仍只接受 Agent ID，不能用名称指定其他 tmux Session。Android 0.3.22 的最近使用首页最多显示20个 Agent，不按大类或 Project 分段，按设备最近使用顺序排列，并以 CLI 最新活动时间补齐从未点选的项目；卡片每行两张，只显示 provider 图标、Agent 名称、tmux 名称与当前状态，颜色规则保持不变，点击后才进入完整介绍页。Android 0.3.21 在 Pixel 与华为/鸿蒙上把系统返回、系统边缘手势和 App 左侧右滑统一为“历史/实时终端 → Agent 完整介绍页 → 最近常用首页”；在最近首页再次返回会打开工作站目录，目录内返回会回到最近首页。Agent 介绍页和最近首页都只能通过左上角 `☰` 主动打开目录（最近首页的返回是额外快捷入口），Project、大类和全部 Agent 结果页仍按原层级返回目录。终端单行输入框与发送按钮之间继续保留 `≡`：tmux Agent 可打开全屏多行编辑器，使用原生复制、粘贴和回车换行；Android 0.3.17 将持续可见的滚动位置条改为 App 自行绘制，修复 API 37 点击 `≡` 后因系统滚动条框架空指针造成的闪退。页面不再放置右上角叉，底部“清空页面”和“提交”会在输入法出现时一起抬升到键盘上方。关闭会丢弃草稿，失败则保留以便重试。非 tmux 的直接 X11 终端继续只允许单行，防止换行被错误执行为多条命令。Android 0.3.8 的历史页可以选择“最新→更早”或“最早→更新”，两者都能只显示用户命令；Android 0.3.12 可进一步搜索用户输入与 CLI 回复，并以黄色背景标出命中关键词。Android 0.3.11 起 CLI 输入辅助行从左到右为 `Tab`、`Enter`、锁定 Ctrl、`/status`、`/fork`、`Esc`，Esc 位于最右侧以减少误触。

Android 0.3.18 首次进入真实工作站时会请求通知权限，请选择“允许”。开启后，每当有权查看的 Agent 得出新结果，手机会播放当前系统通知铃声。Android 0.3.19 不再使用占据屏幕上方的系统横幅，而是在 Agent Console 前台的左上角滑入约 4 秒的 Steam 成就式小卡片，显示 provider、Agent 名称和“已回复”。Android 0.3.23 修复了动画期间切到后台后提示队列可能永久卡住的问题，并允许点击左上角卡片或通知栏中的单次回复记录，直接打开对应 Agent 当前可用的实时终端；若该任务已经离线或没有终端权限，才回到 Agent 介绍页。卡片不会获取键盘焦点，卡片外区域也不拦截当前 App 的触摸。

Android 0.3.20 配合 Desktop/Core 0.6.24 增加完整消息排版。Agent 完成后，实时终端顶部出现 **查看最新回复**；历史页每条消息右上角出现 **排版**。两者都会从电脑上经过验证的 provider 会话记录读取该条完整正文，以全屏 Markdown + LaTeX 模式打开。整页可上下滚动，过宽公式、表格和代码块可左右滑动；关闭后再次打开同一条会保留已排版缓存和阅读位置，改看另一条时才删除旧缓存。正在看的旧内容不会被随后完成的新回复自动替换。该功能不在 CLI 输出过程中实时编译，也不访问外部公式网站。

如果还希望在 Agent Console 退到后台、正在使用其他 App 时显示这个左上角小卡片，请点击顶部铃铛 →“开启后台左上角成就框”→ 在 Android 特殊权限页面允许 Agent Console“显示在其他应用上层”。这个权限是可选项：不授权或以后关闭，只会取消跨 App 的小卡片，后台铃声、振动和通知栏记录仍有效。后台监听期间通知栏还会保留一条无声的“Agent Console 回复监听”，这是 Android 保持后台连接的必要提示，不是故障。Pixel 通常只需允许通知并按需开启上述悬浮权限；华为/鸿蒙还要在手机管家中允许 Agent Console 自启动，并把电池优化设为“不允许优化/不受限制”，否则系统可能在锁屏后停止监听。刚升级后的第一份状态只建立静默基线，不会把以前已经完成的 Agent 一起补报。

Android 0.3.13 的完整 Agent 介绍卡还提供两项管理操作：

1. **修改 Agent 名称与显示名称**：前者是目录与卡片中的名称，后者对应电脑端“终端标题”；不会改 tmux 名称。
2. **从 Agent Console 删除**：确认后只删除 Agent Console 的管理记录，不结束现有 tmux 或 CLI，也不删除 provider 会话历史；如需重新管理，可在电脑端再次发现并加入。

这两项需要 Desktop/Core 0.6.23。手机网络断开后重试不会重复写入；接口也不能借机改变 tmux Session、启动命令、运行目录或目标进程。若电脑端手动关闭该 Agent 的“状态/查看”权限，手机看不到卡片，也不能执行管理操作。

### 13.2 手动启动后由电脑发现

在 Mint 终端示例：

```bash
tmux new -s mobile-test
```

进入 tmux 后：

```bash
cd /你的项目目录
codex
```

也可以将最后一行换成 `claude`、`gemini` 或 `agy`。

在 Agent Console 电脑端使用“发现进程”加入这个 CLI，并确认它被正确绑定到该 tmux session。一个 session 只保留一个 pane。

### 13.3 手机验收

1. 手机先连接 Wi-Fi；
2. 打开 App，检查左侧菜单中的“大类 → Project → Agent”是否与电脑一致；
3. 打开一个 Agent，检查项目、名称、目标、备注、目录、三段会话摘要和状态；
4. 点击“查看实时终端并输入”；
5. 应看到 tmux 中正在变化的文字；
6. 输入一条无破坏性的测试内容，例如：

   ```text
   请只回复 READY，不要修改任何文件。
   ```

7. 点击发送，确认电脑 tmux 收到内容且手机能看到回复；
8. 依次点击 `Esc`、点亮并再次释放 `Ctrl`，再测试 `/status`；确认快捷键状态和电脑 CLI 一致；
9. 打开“历史”，分别验证“最新 → 更早”“最早 → 更新”，再分别勾选“只显示用户输入的命令”；
10. 在历史中分别点击一条用户消息和一条 Agent 消息右上角的“排版”，确认完整 Markdown、行内/行间公式、上下滚动和宽内容左右滑动正常；
11. 等 Agent 完成后回到实时终端，点击顶部“查看最新回复”，确认显示的是最后一条完整回复而不是介绍卡中的末尾 50 字；
12. 关闭后重新打开同一条，确认阅读位置仍保留；再切换另一条，确认打开的是新内容；
13. 在介绍卡修改 Agent 名称和显示名称，确认电脑端同步更新、tmux 名称保持不变；
14. 用一个可重新发现的测试 Agent 验证“从 Agent Console 删除”，确认卡片消失但 tmux 与 CLI 仍在运行；
15. 最后关闭手机 Wi-Fi，使用移动数据重复打开一次 Agent。

移动数据也能连接，才证明公网域名、HTTPS、VPS 和 autossh 整条路径都正常。

### 13.4 验证窗口重新连接和 AI 会话恢复

先让需要保护的 Codex、Claude 或 Antigravity Agent 正常显示在电脑与手机卡片中至少一次。Core 会在周期扫描和每次点击/载入 Agent 窗口的前后识别真实 CLI 会话，并保存经过验证的 Codex UUID、Claude session ID 或 Antigravity conversation ID。尚停留在历史选择器、未选定具体会话的窗口不会被猜测绑定。

1. 只点击 Mint 终端窗口右上角的关闭按钮，不要在 CLI 中输入 `exit`；
2. 确认手机仍可读取该 tmux pane；
3. 在 Mint 的 Agent Console 中点击同一 Agent，程序应重新打开终端并连接原 tmux Session，不会启动第二份镜像 CLI；
4. 如果整个 tmux Session 因误操作消失，Mint 再次点击同一 Agent 时，会用此前经过验证的精确 ID 恢复对话；手机卡片离线时则显示“恢复原会话并打开终端”；
5. 手机点击恢复后会等待 Core 验证新的 PID、pane 和 task，验证成功即自动进入实时终端。

恢复会创建新的 Linux CLI 进程，不能复活原 PID 或尚未写入 provider 历史的内存状态；工作目录中的文件不会被回滚。Agent Console 不使用 `--last` 自动猜测。每次周期扫描以及点击/载入 Agent 窗口时，Core 都会识别并保存当前经过验证的会话标识；若窗口仍停在 `resume --all` 等历史选择器而没有选中具体会话，则不会猜测或覆盖原绑定。旧版没有保存精确 ID 时，程序会结合 Agent 名称、工作目录、首次观察时间和 provider 本机历史寻找唯一可信会话；仍无法唯一确定时，Codex 会打开 `resume --all` 官方选择器、Claude 会打开 `--resume` 选择器，由用户确认后继续，不会留下空 tmux。

## 14. 出错时按现象排查

### 14.1 手机提示“无法解析远程域名”

在 Mint 执行：

```bash
REMOTE_DOMAIN='agentconsole.example.com'
getent ahostsv4 "$REMOTE_DOMAIN"
```

没有 VPS IP：修正 DNS A 记录。

### 14.2 手机提示证书或 HTTPS 错误

在任意浏览器打开：

```text
https://你的远程子域名/healthz
```

- 出现证书警告：域名或 Let’s Encrypt 配置错误；
- 返回 502：证书和 Nginx 正常，但隧道/Gateway 不通；
- 返回健康 JSON：公网链路正常；
- 打开域名根路径显示 404 是正常的，必须访问 `/healthz`。

### 14.3 Doctor 失败

在 Mint 执行：

```bash
agent-console-remote doctor --env-file /home/zlj/.config/agent-console/remote/remote.env --network
systemctl --user status agent-console-core.service agent-console-gateway.service agent-console-tunnel.service --no-pager
journalctl --user -u agent-console-core.service -u agent-console-gateway.service -u agent-console-tunnel.service -n 120 --no-pager
```

常见对应关系：

- `configuration` 失败：`remote.env` 内容或 `0600` 权限错误；
- `ssh-key` 失败：专用公私钥不匹配或文件权限错误；
- `known-hosts` 失败：VPS 地址、SSH 端口或主机指纹不一致；
- `gateway-listener` 失败：Gateway 服务没启动或 43127 被占用；
- `agent-console-tunnel.service` 失败：VPS SSH、专用用户或 authorized key 有问题；
- `public-health` 返回 502：VPS 能处理 HTTPS，但到 Mint 的隧道断开。

如果 Gateway 或 Tunnel 日志出现 `status=226/NAMESPACE`、`/opt/Agentx20Console`，或出现 `SUID sandbox helper` / `status=5/TRAP`，说明仍在使用旧服务模板。安装最新的 0.6.27 deb 后重新执行：

```bash
agent-console-remote install --env-file /home/zlj/.config/agent-console/remote/remote.env --app-executable '/opt/Agent Console/agent-console' --enable
agent-console-remote doctor --env-file /home/zlj/.config/agent-console/remote/remote.env --network
```

不要为此修改 VPS 端口、开放防火墙端口、把 `chrome-sandbox` 改成 4755，或给 Gateway 增加 `--no-sandbox`。

### 14.4 在 VPS 检查

```bash
sudo systemctl status nginx --no-pager
sudo nginx -t
sudo ss -ltnp | grep -E ':(80|443|43128)[[:space:]]'
sudo journalctl -u nginx -n 100 --no-pager
```

正常运行时：

- 80/443 由 Nginx 监听；
- 43128 只显示为 `127.0.0.1:43128`，由 SSH 隧道监听；
- 绝不能显示 `0.0.0.0:43128` 或 `[::]:43128`。

### 14.5 能看卡片但不能看终端或输入

依次确认：

1. 该 Agent 的“状态/事件”权限已勾选；
2. CLI 是 Codex、Claude、Gemini 或 Antigravity；
3. 完整实时文字模式：CLI 正在 tmux 中运行，tmux 只有一个 pane，且 AI CLI 是 pane 的真实前台进程；
4. 非 tmux 输入模式：Mint 登录会话是 X11，`wmctrl` 与 `xdotool` 均已安装，CLI 仍在原交互终端窗口中运行；最好每个 CLI 单独一个窗口，若使用多标签页则该 CLI 必须是窗口当前选中的标签，Core 不会猜测后台标签；
5. Agent Console 发现并绑定的是这个 CLI 的真实 PID，而不是普通 shell 或桌面应用子进程；
6. 需要输入时“消息”权限也已勾选，需要 Ctrl+C 时“Interrupt”也已勾选；
7. 非 tmux 页面显示“已验证直接终端”及状态/会话摘要是正常现象；它不会显示无法安全取得的终端回滚文字。
8. 实时终端顶部和 Agent 卡片提供“历史”：它打开独立只读页面，可从最新向更早或从最开始向更新的方向读取 Mint 上经过验证的 Codex、Claude 或 Antigravity 会话，也可只显示用户命令；不会向 CLI 发送 Ctrl+T，不会暂停当前任务。每个 Core 请求仍最多扫描 512 KiB；Android 0.3.10 每次点击会按低于 VPS 限速的节奏连续跨过最多 32 个纯工具/内部片段（合计最多 16 MiB），不会一次读取巨大文件。正向读到文件末尾后会保存精确字节位置，稍后可用“检查新增记录”只读取 CLI 新追加的内容。历史只需要该 Agent 的“状态/查看”权限。
9. 如果手机提示发送成功，但正文仍停在 CLI 输入框、必须再发“继续”才开始，或某个 tmux CLI 完全收不到输入，请确认 Mint 已安装 0.6.16 或更高版本。新版会在发送前退出吞掉输入的 tmux copy/view mode，并把正文与 Enter 分批、有序送达；Android APK 不需要因此重装。
10. 如果手机新建 Agent 后只能看到卡片、点击恢复又等待几十秒，请确认 Mint 至少安装 0.6.17 且手机至少为 Android 0.3.3。旧版可能让外层 bash 占有前台进程身份，并连续扫描 16 次；新版会直接启动 provider、兼容唯一可信的旧包装会话，并对恢复请求使用持久幂等 ID。

## 15. 日常使用

首次配置完成后，不需要每天操作 VPS、证书或 autossh：

- Mint 登录后 systemd 用户服务自动运行；
- autossh 断线后自动重连；
- Certbot 自动续期证书；
- 手机保留加密会话；
- 新增或导入 Agent 后会自动同步给全部已激活手机；只有需要屏蔽 Agent 或功能时，才在电脑端手动取消对应权限；
- 手机端“恢复原会话并打开终端”使用该 Agent 的“消息”权限；tmux 名称、PID 和 provider 会话 ID 作为只读卡片字段，仅发给拥有该 Agent“查看”权限的已配对手机，不写入 Supabase 或远程任务账本；
- 手机丢失时，在电脑端立即撤销该手机。

建议长期使用的 AI CLI 都从 tmux 启动；非 tmux 直接输入适合已经在 X11 原始终端中运行、暂时不方便迁移的会话。

## 16. 安全关闭与卸载

如果暂时不想允许手机连接，最简单的方法是在电脑端 **设置 → 手机遥控 → 关闭手机遥控**。

需要停止 Mint 服务时：

```bash
systemctl --user disable --now agent-console-tunnel.service agent-console-gateway.service
```

需要移除生成的 Mint 服务文件时：

```bash
agent-console-remote uninstall
```

这会保留 `remote.env` 和 SSH key，避免误删后无法恢复。

需要移除 VPS 配置时，在 VPS 上传的 bundle 中执行其 `uninstall.sh`。不要手工删除 SSH 配置片段或 Nginx 文件，以免破坏 VPS 的其他服务。

## 17. 最终验收清单

全部打勾才算完成：

- [ ] Mint 的 Agent Console 版本是 `0.6.27`，手机端版本是 `0.3.25`；
- [ ] 原有大类、Project 和 Agent 完整保留；
- [ ] 域名 A 记录指向 VPS；
- [ ] `https://远程域名/healthz` 没有证书警告；
- [ ] Supabase migration 执行成功；
- [ ] Supabase 配置使用 publishable/anon key，而不是 secret/service-role key；
- [ ] `remote.env` 权限为 `0600`；
- [ ] VPS 的 43128 只绑定 `127.0.0.1`，未对公网开放；
- [ ] Mint 的 43127 只绑定 `127.0.0.1`；
- [ ] Core、Gateway、Tunnel 三个服务均为 active；
- [ ] `agent-console-remote doctor --network` 全部 PASS；
- [ ] 手机与电脑显示相同六位安全码后完成配对；
- [ ] 手机默认显示全部受管 Agent；手动关闭权限后对应内容或操作确实不可用，且刷新后不会自动恢复；
- [ ] 完成任务的终端出现“查看最新回复”，历史每条消息出现“排版”，且能打开完整 Markdown + LaTeX 文档；
- [ ] 手机可修改 Agent 名称和显示名称，且不能借此重命名 tmux；仅移除管理记录时 tmux、CLI 与 provider 历史均保留；
- [ ] Wi-Fi 和移动数据下都能查看卡片；
- [ ] 单窗格 tmux 中的 AI CLI 能显示实时文字并接收测试输入；或已验证非 tmux X11 CLI 能显示状态摘要并接收测试输入。

完成这张清单以后，手机遥控才算真正部署成功。
