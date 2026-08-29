package com.agentconsole.mobile.notifications;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public final class ReplyCompletionPolicyTest {
    @Test
    public void onlyCompletedStateHasACompletionFingerprint() {
        assertEquals("", ReplyCompletionPolicy.fingerprint("working", "task-1", 3, "later"));
        assertEquals("task:task-1:4", ReplyCompletionPolicy.fingerprint("completed", "task-1", 4, "later"));
    }

    @Test
    public void firstSnapshotIsSilentAndRepeatedEventsAreDeduplicated() {
        String fingerprint = ReplyCompletionPolicy.fingerprint("completed", "task-1", 4, "");
        assertFalse(ReplyCompletionPolicy.shouldNotify(false, "", fingerprint));
        assertFalse(ReplyCompletionPolicy.shouldNotify(true, fingerprint, fingerprint));
        assertTrue(ReplyCompletionPolicy.shouldNotify(true, "task:task-1:2", fingerprint));
    }

    @Test
    public void fallsBackToAgentUpdateWhenNoTaskExists() {
        assertEquals(
                "agent:2026-08-28T12:00:00Z",
                ReplyCompletionPolicy.fingerprint("completed", "", -1, "2026-08-28T12:00:00Z")
        );
    }
}
