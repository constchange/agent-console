package com.agentconsole.mobile.network;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public final class AgentConsoleClientStreamTest {
    @Test
    public void parsesAuthorizedCompletionEvent() throws Exception {
        AgentConsoleClient.StreamEvent event = AgentConsoleClient.parseStreamData("""
                {"seq":42,"type":"task.status_changed","payload":{"seq":42,"taskId":"task-7","taskVersion":9,"type":"task.status_changed","status":"completed","summary":"done","createdAt":"2026-08-28T12:00:00Z"},"createdAt":"2026-08-28T12:00:00Z"}
                """);
        assertFalse(event.reset);
        assertEquals(42, event.sequence);
        assertEquals("task-7", event.taskId);
        assertEquals(9, event.taskVersion);
        assertEquals("completed", event.status);
    }

    @Test
    public void parsesStreamResetWithoutTreatingItAsAReply() throws Exception {
        AgentConsoleClient.StreamEvent event = AgentConsoleClient.parseStreamData("""
                {"seq":0,"type":"stream.reset","payload":{"streamId":"stream-new","oldestAvailableSeq":20,"latestSeq":99},"createdAt":"2026-08-28T12:00:00Z"}
                """);
        assertTrue(event.reset);
        assertEquals("stream-new", event.resetStreamId);
        assertEquals(99, event.resetLatestSeq);
        assertEquals("", event.status);
    }
}
