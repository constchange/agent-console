package com.agentconsole.mobile.ui;

/**
 * Rejects delayed or in-flight UI polling work once an Activity has stopped,
 * including work that was scheduled before a later stop/start cycle.
 */
public final class VisiblePollingPolicy {
    private VisiblePollingPolicy() {}

    public static boolean isCurrent(
            boolean activityVisible,
            int scheduledVisibilityGeneration,
            int currentVisibilityGeneration
    ) {
        return activityVisible && scheduledVisibilityGeneration == currentVisibilityGeneration;
    }
}
