package com.agentconsole.mobile.data;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.junit.Test;

public final class ModelsTest {
    private static Models.Agent agent(Integer pid, String sessionId) {
        return new Models.Agent(
                "agent-1", "project-1", 0, "Codex", "codex", "", "#123456", "working",
                pid, sessionId, "2026-08-18T12:00:00.000Z", null, "/workspace", "", "", "", "", "",
                null, new Models.Capabilities(true, true, false, true, false, false, false)
        );
    }

    @Test
    public void retainsReadOnlyPidAndProviderSessionId() {
        Models.Agent parsed = agent(4321, "019fe14c-e23f-7000-8000-000000000501");
        assertEquals(Integer.valueOf(4321), parsed.pid);
        assertEquals("019fe14c-e23f-7000-8000-000000000501", parsed.sessionId);
    }

    @Test
    public void acceptsOfflineAgentWithoutPid() {
        Models.Agent parsed = agent(null, "8800ced3-72c2-4078-a8af-9c124894410e");
        assertNull(parsed.pid);
        assertEquals("8800ced3-72c2-4078-a8af-9c124894410e", parsed.sessionId);
    }
}
