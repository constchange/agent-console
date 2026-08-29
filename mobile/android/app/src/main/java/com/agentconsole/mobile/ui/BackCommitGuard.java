package com.agentconsole.mobile.ui;

/**
 * Prevents one physical edge swipe from committing two navigation steps when
 * both a vendor's system Back callback and the app's raw-touch fallback arrive.
 */
public final class BackCommitGuard {
    private final long duplicateWindowMillis;
    private long lastCommitMillis = Long.MIN_VALUE;

    public BackCommitGuard(long duplicateWindowMillis) {
        if (duplicateWindowMillis <= 0) {
            throw new IllegalArgumentException("Duplicate window must be positive.");
        }
        this.duplicateWindowMillis = duplicateWindowMillis;
    }

    public boolean tryCommit(long nowMillis) {
        if (nowMillis < 0) throw new IllegalArgumentException("Monotonic time cannot be negative.");
        if (lastCommitMillis != Long.MIN_VALUE
                && nowMillis >= lastCommitMillis
                && nowMillis - lastCommitMillis < duplicateWindowMillis) {
            return false;
        }
        lastCommitMillis = nowMillis;
        return true;
    }
}
