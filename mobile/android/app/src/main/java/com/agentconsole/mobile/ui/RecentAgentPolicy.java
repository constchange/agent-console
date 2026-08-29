package com.agentconsole.mobile.ui;

import com.agentconsole.mobile.data.Models;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** Pure selection policy for the bounded recent-Agent home screen. */
public final class RecentAgentPolicy {
    public static final int COMPACT_HOME_LIMIT = 20;
    public static final int COMPACT_HOME_COLUMNS = 2;

    private RecentAgentPolicy() {}

    public static int compactHomeRowCount(int agentCount) {
        if (agentCount <= 0) return 0;
        return (agentCount + COMPACT_HOME_COLUMNS - 1) / COMPACT_HOME_COLUMNS;
    }

    public static List<Models.Agent> select(
            List<Models.Agent> available,
            List<String> recentIds,
            int limit
    ) {
        if (available == null || available.isEmpty() || limit <= 0) return List.of();
        Map<String, Models.Agent> byId = new HashMap<>();
        for (Models.Agent agent : available) byId.put(agent.id, agent);

        ArrayList<Models.Agent> result = new ArrayList<>();
        Set<String> added = new HashSet<>();
        if (recentIds != null) {
            for (String id : recentIds) {
                Models.Agent agent = byId.get(id);
                if (agent != null && added.add(agent.id)) result.add(agent);
                if (result.size() >= limit) return List.copyOf(result);
            }
        }

        ArrayList<Models.Agent> fallback = new ArrayList<>(available);
        fallback.sort(Comparator
                .comparing((Models.Agent agent) -> safe(agent.updatedAt), Comparator.reverseOrder())
                .thenComparing(agent -> safe(agent.name)));
        for (Models.Agent agent : fallback) {
            if (added.add(agent.id)) result.add(agent);
            if (result.size() >= limit) break;
        }
        return List.copyOf(result);
    }

    private static String safe(String value) {
        return value == null ? "" : value;
    }
}
