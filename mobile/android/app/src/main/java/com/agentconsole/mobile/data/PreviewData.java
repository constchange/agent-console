package com.agentconsole.mobile.data;

import java.time.Instant;
import java.util.List;

public final class PreviewData {
    private PreviewData() {}

    public static Models.Dashboard dashboard() {
        Models.Capabilities full = new Models.Capabilities(true, true, true, false, true, true, true);
        Models.Task running = new Models.Task(
                "task-codex-1", "agent-codex", "tmux-compatibility", "running",
                "Codex is working in a verified tmux pane.",
                "2026-08-13T08:21:00.000Z", "2026-08-13T09:45:00.000Z", 12, true
        );
        Models.Task waiting = new Models.Task(
                "task-claude-1", "agent-claude", "tmux-compatibility", "needs_input",
                "Claude is waiting for input.",
                "2026-08-13T08:32:00.000Z", "2026-08-13T09:43:00.000Z", 7, true
        );
        return new Models.Dashboard(
                Instant.now().toString(),
                List.of(
                        new Models.ProjectGroup("group-work", "远程工作站", 0),
                        new Models.ProjectGroup("group-lab", "实验室", 1)
                ),
                List.of(
                        new Models.Project("project-console", "group-work", "Agent Console", "", "#4C9EEB", 0),
                        new Models.Project("project-research", "group-work", "研究与写作", "", "#9B72CF", 1),
                        new Models.Project("project-ops", "group-lab", "VPS 运维", "", "#43A680", 0)
                ),
                List.of(
                        new Models.Agent(
                                "agent-codex", "project-console", 0, "Pixel 6 手机端", "codex", "", "#4C9EEB", "working",
                                43121, "019fe14c-e23f-7000-8000-000000000301",
                                "2026-08-13T09:45:00.000Z", "2026-08-13T08:21:00.000Z", "/home/zlj/workspace/projects/agent-console",
                                "完成 Android 客户端并生成可安装 APK", "VPS 443 反向转发；不使用 Tailscale。",
                                "阅读现有 Gateway 协议并开发 Pixel 6 竖屏客户端", "联调实时终端画面和安全输入",
                                "Core 与移动端协议扩展已通过回归测试。", running, full
                        ),
                        new Models.Agent(
                                "agent-claude", "project-console", 1, "协议复核", "claude", "", "#4C9EEB", "needs_attention",
                                43142, "019fe14c-e23f-7000-8000-000000000302",
                                "2026-08-13T09:43:00.000Z", "2026-08-13T08:32:00.000Z", "/home/zlj/workspace/projects/agent-console",
                                "检查移动端安全边界", "等待确认异常状态文案。",
                                "检查配对协议是否存在重放窗口", "复核 pairing status 的授权",
                                "已确认公钥签名和 nonce 防重放逻辑。", waiting, full
                        ),
                        new Models.Agent(
                                "agent-gemini", "project-research", 0, "资料整理", "antigravity", "", "#9B72CF", "completed",
                                null, "8800ced3-72c2-4078-a8af-9c124894410e",
                                "2026-08-13T09:02:00.000Z", "2026-08-13T07:10:00.000Z", "/home/zlj/lab",
                                "整理远程工作站文档", "仅显示电脑端授权给本机的 Agent。",
                                "汇总 VPS 远程接入架构", "核对 Mint tunnel DNS 限制",
                                "文档确认使用 autossh 反向端口转发。", null, new Models.Capabilities(true, true, false, true, false, false, false)
                        )
                )
        );
    }

    public static Models.TerminalFrame terminalFrame(String taskId) {
        return new Models.TerminalFrame(
                taskId,
                "╭─ Agent Console / Pixel 6 ─────────────────────────╮\n"
                        + "│ Core Gateway: connected                         │\n"
                        + "│ Device signature: verified                      │\n"
                        + "╰─────────────────────────────────────────────────╯\n\n"
                        + "› 联调实时终端画面和安全输入\n\n"
                        + "• Reading remote dashboard tree\n"
                        + "• Rendering one Agent card per phone viewport\n"
                        + "• Polling tmux frame through signed HTTPS\n\n"
                        + "现在可以从下方输入框向这个 CLI 发送命令。",
                Instant.now().toString(), 42, 96, 28
        );
    }

    public static Models.HistoryPage historyPage(String agentId, Long before) {
        boolean older = before != null;
        List<Models.HistoryEntry> entries = older
                ? List.of(
                        new Models.HistoryEntry(
                                "history-preview-1", "user",
                                "阅读仓库文档与现有远程协议，先理解项目结构。",
                                "2026-08-13T08:21:00.000Z", false),
                        new Models.HistoryEntry(
                                "history-preview-2", "assistant",
                                "已完成结构梳理，并确认手机端只能通过经过签名的 Gateway 接口访问。",
                                "2026-08-13T08:24:00.000Z", false)
                )
                : List.of(
                        new Models.HistoryEntry(
                                "history-preview-3", "user",
                                "修复手机端实时终端滚动，并增加独立的分页历史页面。",
                                "2026-08-13T09:40:00.000Z", false),
                        new Models.HistoryEntry(
                                "history-preview-4", "assistant",
                                "历史页面现在按字节游标分段读取，不再向 CLI 模拟 Ctrl+T。",
                                "2026-08-13T09:45:00.000Z", false)
                );
        return new Models.HistoryPage(
                agentId,
                "codex",
                "019fe14c-e23f-7000-8000-000000000301",
                Instant.now().toString(),
                18L * 1024L * 1024L,
                512L * 1024L,
                entries,
                older ? null : 8L * 1024L * 1024L,
                !older
        );
    }
}
