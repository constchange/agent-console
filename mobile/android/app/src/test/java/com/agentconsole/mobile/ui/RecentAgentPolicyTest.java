package com.agentconsole.mobile.ui;

import static org.junit.Assert.assertEquals;

import com.agentconsole.mobile.data.Models;

import org.junit.Test;

import java.util.ArrayList;
import java.util.List;

public final class RecentAgentPolicyTest {
    private static Models.Agent agent(String id, String name, String updatedAt) {
        return new Models.Agent(
                id, "project", 0, name, name, "codex", "codex", "", "#123456", "working",
                123, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", id + "-tmux", updatedAt, null,
                "/workspace", "", "", "", "", "", null,
                new Models.Capabilities(true, true, true, true, false, true, false, true)
        );
    }

    @Test
    public void preservesDeviceRecencyThenFillsByLatestActivity() {
        Models.Agent olderFavorite = agent("favorite", "Favorite", "2026-08-20T10:00:00.000Z");
        Models.Agent newest = agent("newest", "Newest", "2026-08-23T10:00:00.000Z");
        Models.Agent middle = agent("middle", "Middle", "2026-08-22T10:00:00.000Z");

        List<Models.Agent> selected = RecentAgentPolicy.select(
                List.of(olderFavorite, newest, middle),
                List.of("missing", "favorite", "favorite"),
                3
        );

        assertEquals(List.of("favorite", "newest", "middle"), selected.stream().map(agent -> agent.id).toList());
    }

    @Test
    public void usesLatestActivityForAFirstRunAndHonorsLimit() {
        List<Models.Agent> selected = RecentAgentPolicy.select(List.of(
                agent("older", "Older", "2026-08-20T10:00:00.000Z"),
                agent("newest", "Newest", "2026-08-23T10:00:00.000Z"),
                agent("middle", "Middle", "2026-08-22T10:00:00.000Z")
        ), List.of(), 2);

        assertEquals(List.of("newest", "middle"), selected.stream().map(agent -> agent.id).toList());
    }

    @Test
    public void compactHomeKeepsTwentyMostRecentAgentsInTimeOrder() {
        ArrayList<Models.Agent> available = new ArrayList<>();
        for (int index = 1; index <= 21; index++) {
            String suffix = String.format("%02d", index);
            available.add(agent(
                    "agent-" + suffix,
                    "Agent " + suffix,
                    "2026-08-23T00:" + suffix + ":00.000Z"
            ));
        }

        List<Models.Agent> selected = RecentAgentPolicy.select(
                available,
                List.of(),
                RecentAgentPolicy.COMPACT_HOME_LIMIT
        );

        assertEquals(20, selected.size());
        assertEquals("agent-21", selected.get(0).id);
        assertEquals("agent-14", selected.get(7).id);
        assertEquals("agent-02", selected.get(19).id);
    }

    @Test
    public void compactHomeUsesTwoColumnsAndTenRowsForTwentyAgents() {
        assertEquals(2, RecentAgentPolicy.COMPACT_HOME_COLUMNS);
        assertEquals(0, RecentAgentPolicy.compactHomeRowCount(0));
        assertEquals(1, RecentAgentPolicy.compactHomeRowCount(1));
        assertEquals(1, RecentAgentPolicy.compactHomeRowCount(2));
        assertEquals(2, RecentAgentPolicy.compactHomeRowCount(3));
        assertEquals(10, RecentAgentPolicy.compactHomeRowCount(20));
    }
}
