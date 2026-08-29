package com.agentconsole.mobile.data;

import java.time.Instant;
import java.util.List;

public final class PreviewData {
    private PreviewData() {}

    public static Models.Dashboard dashboard() {
        Models.Capabilities full = new Models.Capabilities(true, true, true, true, false, true, true, true);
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
                                "agent-codex", "project-console", 0, "Pixel 6 手机端", "Pixel 6 手机端", "codex", "codex", "", "#4C9EEB", "working",
                                43121, "019fe14c-e23f-7000-8000-000000000301", "pixel6-codex",
                                "2026-08-13T09:45:00.000Z", "2026-08-13T08:21:00.000Z", "/home/zlj/workspace/projects/agent-console",
                                "完成 Android 客户端并生成可安装 APK", "VPS 443 反向转发；不使用 Tailscale。",
                                "阅读现有 Gateway 协议并开发 Pixel 6 竖屏客户端", "联调实时终端画面和安全输入",
                                "Core 与移动端协议扩展已通过回归测试。", running, full
                        ),
                        new Models.Agent(
                                "agent-claude", "project-console", 1, "协议复核", "协议复核终端", "claude", "claude", "", "#4C9EEB", "needs_attention",
                                43142, "019fe14c-e23f-7000-8000-000000000302", "protocol-review",
                                "2026-08-13T09:43:00.000Z", "2026-08-13T08:32:00.000Z", "/home/zlj/workspace/projects/agent-console",
                                "检查移动端安全边界", "等待确认异常状态文案。",
                                "检查配对协议是否存在重放窗口", "复核 pairing status 的授权",
                                "已确认公钥签名和 nonce 防重放逻辑。", waiting, full
                        ),
                        new Models.Agent(
                                "agent-gemini", "project-research", 0, "资料整理", "资料整理终端", "antigravity", "gemini", "", "#9B72CF", "completed",
                                null, "8800ced3-72c2-4078-a8af-9c124894410e", "research-gemini",
                                "2026-08-13T09:02:00.000Z", "2026-08-13T07:10:00.000Z", "/home/zlj/lab",
                                "整理远程工作站文档", "仅显示电脑端授权给本机的 Agent。",
                                "汇总 VPS 远程接入架构", "核对 Mint tunnel DNS 限制",
                                "文档确认使用 autossh 反向端口转发。", null, new Models.Capabilities(true, true, true, false, true, false, false, false)
                        )
                )
        );
    }

    public static Models.TerminalFrame terminalFrame(String taskId) {
        return new Models.TerminalFrame(
                "agent-codex",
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
                Instant.now().toString(), 42, 96, 28, "completed", 13
        );
    }

    public static Models.HistoryPage historyPage(
            String agentId,
            String direction,
            String filter,
            String query,
            Long cursor
    ) {
        boolean nextPage = cursor != null;
        boolean olderSet = "backward".equals(direction) ? nextPage : !nextPage;
        List<Models.HistoryEntry> entries = olderSet
                ? List.of(
                        new Models.HistoryEntry(
                                "history-1048576", "user",
                                "阅读仓库文档与现有远程协议，先理解项目结构。",
                                "2026-08-13T08:21:00.000Z", false),
                        new Models.HistoryEntry(
                                "history-2097152", "assistant",
                                "## 结构结论\n\n已完成结构梳理，并确认手机端只能通过经过签名的 Gateway 接口访问。行内公式 $E=mc^2$ 可以排版。",
                                "2026-08-13T08:24:00.000Z", false)
                )
                : List.of(
                        new Models.HistoryEntry(
                                "history-3145728", "user",
                                "修复手机端实时终端滚动，并增加独立的分页历史页面。",
                                "2026-08-13T09:40:00.000Z", false),
                        new Models.HistoryEntry(
                                "history-4194304", "assistant",
                                "# 最新完整回复\n\n历史页面现在按字节游标分段读取，不再向 CLI 模拟 Ctrl+T。\n\n$$\\int_0^1 x^2\\,dx=\\frac{1}{3}$$\n\n```text\n代码中的 $HOME 不会被当作公式。\n```",
                                "2026-08-13T09:45:00.000Z", false)
                );
        if ("user".equals(filter)) {
            java.util.ArrayList<Models.HistoryEntry> users = new java.util.ArrayList<>();
            for (Models.HistoryEntry entry : entries) if ("user".equals(entry.role)) users.add(entry);
            entries = users;
        }
        if (query != null && !query.isBlank()) {
            java.util.ArrayList<Models.HistoryEntry> matches = new java.util.ArrayList<>();
            for (Models.HistoryEntry entry : entries) {
                if (entry.text.toLowerCase(java.util.Locale.ROOT).contains(query.toLowerCase(java.util.Locale.ROOT))) {
                    matches.add(entry);
                }
            }
            entries = matches;
        }
        Long nextCursor = nextPage ? null : 8L * 1024L * 1024L;
        return new Models.HistoryPage(
                agentId,
                "codex",
                "019fe14c-e23f-7000-8000-000000000301",
                Instant.now().toString(),
                18L * 1024L * 1024L,
                512L * 1024L,
                entries,
                direction,
                filter,
                query,
                nextCursor,
                "backward".equals(direction) ? nextCursor : null,
                !nextPage
        );
    }

    public static Models.MessageDocumentChunk messageDocument(
            String agentId,
            String selector,
            int cursor
    ) {
        String messageId = "latest".equals(selector) ? "history-4194304" : selector;
        String role = "history-1048576".equals(messageId) || "history-3145728".equals(messageId)
                ? "user"
                : "assistant";
        String content;
        if ("history-1048576".equals(messageId)) {
            content = "阅读仓库文档与现有远程协议，先理解项目结构。";
        } else if ("history-2097152".equals(messageId)) {
            content = "## 结构结论\n\n已完成结构梳理，并确认手机端只能通过经过签名的 Gateway 接口访问。行内公式 $E=mc^2$ 可以排版。";
        } else if ("history-3145728".equals(messageId)) {
            content = "修复手机端实时终端滚动，并增加独立的分页历史页面。";
        } else {
            messageId = "history-4194304";
            role = "assistant";
            content = "# 最新完整回复\n\n这是完整消息，不是卡片中最后 50 个字的摘要。\n\n"
                    + "行内公式 $E=mc^2$ 与行间公式都应正常显示：\n\n"
                    + "$$\\int_0^1 x^2\\,dx=\\frac{1}{3}$$\n\n"
                    + "| 项目 | 结果 |\n|---|---|\n| Markdown | 已排版 |\n| LaTeX | 已渲染 |\n\n"
                    + "```text\n代码中的 $HOME 和 $$literal$$ 保持原样。\n```";
        }
        return new Models.MessageDocumentChunk(
                agentId,
                "codex",
                "019fe14c-e23f-7000-8000-000000000301",
                messageId,
                role,
                "2026-08-13T09:45:00.000Z",
                "preview-" + messageId,
                cursor,
                cursor == 0 ? content : "",
                null,
                true
        );
    }
}
