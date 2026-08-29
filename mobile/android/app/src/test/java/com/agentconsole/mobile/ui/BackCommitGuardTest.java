package com.agentconsole.mobile.ui;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public final class BackCommitGuardTest {
    @Test
    public void consumesASecondDeliveryOfTheSamePhysicalSwipe() {
        BackCommitGuard guard = new BackCommitGuard(300);
        assertTrue(guard.tryCommit(1_000));
        assertFalse(guard.tryCommit(1_020));
        assertTrue(guard.tryCommit(1_300));
    }

    @Test(expected = IllegalArgumentException.class)
    public void rejectsInvalidMonotonicTime() {
        new BackCommitGuard(300).tryCommit(-1);
    }
}
