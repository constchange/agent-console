package com.agentconsole.mobile.data;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.json.JSONObject;
import org.junit.Test;

public final class ModelsTest {
    private static Models.Agent agent(Integer pid, String sessionId) {
        return new Models.Agent(
                "agent-1", "project-1", 0, "Codex", "Codex terminal", "codex", "codex", "", "#123456", "working",
                pid, sessionId, "codex-work", "2026-08-18T12:00:00.000Z", null, "/workspace", "", "", "", "", "",
                null, new Models.Capabilities(true, true, true, false, true, false, false, false)
        );
    }

    @Test
    public void retainsReadOnlyPidAndProviderSessionId() {
        Models.Agent parsed = agent(4321, "019fe14c-e23f-7000-8000-000000000501");
        assertEquals(Integer.valueOf(4321), parsed.pid);
        assertEquals("019fe14c-e23f-7000-8000-000000000501", parsed.sessionId);
        assertEquals("codex-work", parsed.tmuxSession);
    }

    @Test
    public void acceptsOfflineAgentWithoutPid() {
        Models.Agent parsed = agent(null, "8800ced3-72c2-4078-a8af-9c124894410e");
        assertNull(parsed.pid);
        assertEquals("8800ced3-72c2-4078-a8af-9c124894410e", parsed.sessionId);
    }

    @Test
    public void parsesFreshTaskStateFromTerminalFrame() throws Exception {
        Models.TerminalFrame frame = Models.parseTerminalFrame(new JSONObject()
                .put("agentId", "agent-1")
                .put("taskId", "task-1")
                .put("content", "done")
                .put("capturedAt", "2026-08-28T10:00:00.000Z")
                .put("sequence", 9)
                .put("columns", 90)
                .put("rows", 30)
                .put("taskStatus", "completed")
                .put("taskVersion", 12));
        assertEquals("agent-1", frame.agentId);
        assertEquals("completed", frame.taskStatus);
        assertEquals(12, frame.taskVersion);
    }

    @Test
    public void parsesConcreteMessageDocumentChunk() throws Exception {
        Models.MessageDocumentChunk chunk = Models.parseMessageDocumentChunk(new JSONObject()
                .put("agentId", "agent-1")
                .put("provider", "codex")
                .put("sessionId", "session-1")
                .put("messageId", "history-2048")
                .put("role", "assistant")
                .put("timestamp", JSONObject.NULL)
                .put("fingerprint", "abc")
                .put("cursor", 0)
                .put("content", "# Complete")
                .put("nextCursor", 10)
                .put("complete", false));
        assertEquals("history-2048", chunk.messageId);
        assertEquals("# Complete", chunk.content);
        assertEquals(Integer.valueOf(10), chunk.nextCursor);
        assertNull(chunk.timestamp);
    }

}
