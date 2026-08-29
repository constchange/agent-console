package com.agentconsole.mobile.ui;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public final class HistoryScanPolicyTest {
    private static final long CHUNK = 512L * 1024L;

    @Test
    public void crossesObservedSparseToolRunsWithoutUnboundedReading() {
        assertTrue(HistoryScanPolicy.shouldContinue(
                "forward", 0, true, 26L * CHUNK, 27L * CHUNK, 27, 27L * CHUNK));
        assertFalse(HistoryScanPolicy.shouldContinue(
                "forward", 0, true, 31L * CHUNK, 32L * CHUNK, 32, 32L * CHUNK));
        assertFalse(HistoryScanPolicy.shouldContinue(
                "forward", 0, true, 30L * CHUNK, 31L * CHUNK, 31,
                HistoryScanPolicy.MAX_EMPTY_SCAN_BYTES_PER_ACTION));
    }

    @Test
    public void stopsOnMessagesEndOfFileOrAStalledCursor() {
        assertFalse(HistoryScanPolicy.shouldContinue("forward", 1, true, 0L, CHUNK, 1, CHUNK));
        assertFalse(HistoryScanPolicy.shouldContinue("forward", 0, false, 0L, CHUNK, 1, CHUNK));
        assertFalse(HistoryScanPolicy.shouldContinue("forward", 0, true, CHUNK, CHUNK, 1, CHUNK));
        assertFalse(HistoryScanPolicy.shouldContinue("backward", 0, true, CHUNK, 2L * CHUNK, 1, CHUNK));
        assertTrue(HistoryScanPolicy.shouldContinue("backward", 0, true, 2L * CHUNK, CHUNK, 1, CHUNK));
    }
}
