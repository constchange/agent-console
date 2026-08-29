package com.agentconsole.mobile;

import android.content.Context;

import androidx.test.core.app.ApplicationProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;

import com.agentconsole.mobile.data.Models;
import com.agentconsole.mobile.notifications.ReplyMonitorStore;

import org.junit.Test;
import org.junit.runner.RunWith;

import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

/** Device-backed regression for the durable notification baseline and dedup cursor. */
@RunWith(AndroidJUnit4.class)
public final class ReplyMonitorStoreSmokeTest {
    @Test
    public void firstDashboardIsSilentAndNewCompletionIsDeliveredExactlyOnce() {
        Context context = ApplicationProvider.getApplicationContext();
        ReplyMonitorStore store = new ReplyMonitorStore(context);
        store.clearSessionState();
        String workstationId = "reply-monitor-test-workstation";

        assertTrue(store.observeDashboard(
                workstationId,
                dashboard(completedAgent(1), 10)
        ).isEmpty());
        assertEquals(10, store.cursor(workstationId).afterSeq);

        List<Models.Agent> changed = store.observeDashboard(
                workstationId,
                dashboard(completedAgent(2), 11)
        );
        assertEquals(1, changed.size());
        assertEquals("agent-reply-test", changed.get(0).id);
        assertTrue(store.observeDashboard(
                workstationId,
                dashboard(completedAgent(2), 11)
        ).isEmpty());
    }

    private static Models.Dashboard dashboard(Models.Agent agent, long latestSeq) {
        return new Models.Dashboard(
                "2026-08-28T12:00:00Z",
                List.of(),
                List.of(),
                List.of(agent),
                new Models.EventCursor("reply-monitor-test-stream", 1, latestSeq)
        );
    }

    private static Models.Agent completedAgent(int version) {
        Models.Task task = new Models.Task(
                "task-reply-test",
                "agent-reply-test",
                "tmux-compatibility",
                "completed",
                "done",
                "2026-08-28T11:59:00Z",
                "2026-08-28T12:00:00Z",
                version,
                true
        );
        return new Models.Agent(
                "agent-reply-test",
                "project-test",
                0,
                "Reviewer",
                "Reviewer",
                "codex",
                "codex",
                "",
                "#4f8cff",
                "completed",
                1234,
                "session-test",
                "reviewer",
                "2026-08-28T12:00:00Z",
                "2026-08-28T11:00:00Z",
                "/workspace",
                "",
                "",
                "first",
                "latest",
                "done",
                task,
                new Models.Capabilities(true, true, true, true, true, true, true, true)
        );
    }
}
