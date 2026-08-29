package com.agentconsole.mobile.data;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;

import java.util.ArrayList;
import java.util.List;

/** Device-private MRU Agent identifiers for the mobile home screen. */
public final class RecentAgentStore {
    private static final String PREFS = "agent-console-mobile-ui";
    private static final String WORKSTATION = "recent-workstation";
    private static final String AGENTS = "recent-agent-ids";
    private static final int MAX_STORED = 20;

    private final SharedPreferences preferences;

    public RecentAgentStore(Context context) {
        preferences = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    public synchronized List<String> load(String workstationId) {
        if (workstationId == null || workstationId.isBlank()) return List.of();
        if (!workstationId.equals(preferences.getString(WORKSTATION, ""))) return List.of();
        String encoded = preferences.getString(AGENTS, "[]");
        ArrayList<String> result = new ArrayList<>();
        try {
            JSONArray values = new JSONArray(encoded);
            for (int index = 0; index < values.length() && result.size() < MAX_STORED; index++) {
                String id = values.optString(index, "").trim();
                if (validId(id) && !result.contains(id)) result.add(id);
            }
        } catch (Exception ignored) {
            preferences.edit().remove(AGENTS).apply();
        }
        return List.copyOf(result);
    }

    public synchronized void markUsed(String workstationId, String agentId) {
        if (workstationId == null || workstationId.isBlank() || !validId(agentId)) return;
        ArrayList<String> values = new ArrayList<>(load(workstationId));
        values.remove(agentId);
        values.add(0, agentId);
        while (values.size() > MAX_STORED) values.remove(values.size() - 1);
        JSONArray encoded = new JSONArray();
        for (String value : values) encoded.put(value);
        preferences.edit()
                .putString(WORKSTATION, workstationId)
                .putString(AGENTS, encoded.toString())
                .apply();
    }

    public synchronized void clear() {
        preferences.edit().remove(WORKSTATION).remove(AGENTS).apply();
    }

    private static boolean validId(String value) {
        return value != null && value.matches("^[a-zA-Z0-9_.:-]{1,128}$");
    }
}
