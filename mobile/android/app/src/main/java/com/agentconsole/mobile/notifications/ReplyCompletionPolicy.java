package com.agentconsole.mobile.notifications;

/** Pure completion identity and deduplication rules. */
public final class ReplyCompletionPolicy {
    private ReplyCompletionPolicy() {}

    public static String fingerprint(
            String status,
            String taskId,
            int taskVersion,
            String fallbackUpdatedAt
    ) {
        if (!"completed".equals(status)) return "";
        String safeTaskId = taskId == null ? "" : taskId.trim();
        if (!safeTaskId.isEmpty() && taskVersion >= 0) {
            return "task:" + safeTaskId + ":" + taskVersion;
        }
        String safeUpdatedAt = fallbackUpdatedAt == null ? "" : fallbackUpdatedAt.trim();
        return safeUpdatedAt.isEmpty() ? "" : "agent:" + safeUpdatedAt;
    }

    public static boolean shouldNotify(boolean initialized, String previous, String current) {
        return initialized
                && current != null
                && !current.isEmpty()
                && !current.equals(previous == null ? "" : previous);
    }
}
