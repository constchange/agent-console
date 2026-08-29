package com.agentconsole.mobile.ui;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public final class VisiblePollingPolicyTest {
    @Test
    public void visibleActivityAcceptsCurrentPollingGeneration() {
        assertTrue(VisiblePollingPolicy.isCurrent(true, 4, 4));
    }

    @Test
    public void stoppedActivityRejectsPolling() {
        assertFalse(VisiblePollingPolicy.isCurrent(false, 4, 4));
    }

    @Test
    public void restartedActivityRejectsWorkScheduledBeforeStop() {
        assertFalse(VisiblePollingPolicy.isCurrent(true, 4, 6));
    }
}
