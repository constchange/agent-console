package com.agentconsole.mobile.notifications;

import android.content.Context;
import android.content.SharedPreferences;

import com.agentconsole.mobile.data.Models;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Set;

/** Private durable cursor and completion fingerprints for exactly-once user alerts. */
public final class ReplyMonitorStore {
    private static final String PREFS = "agent-console-reply-monitor";
    private static final String ENABLED = "enabled";
    private static final String PERMISSION_PROMPTED = "permission-prompted";
    private static final String OVERLAY_PROMPTED = "overlay-prompted";
    private static final String WORKSTATION = "workstation";
    private static final String INITIALIZED = "initialized";
    private static final String STREAM_ID = "stream-id";
    private static final String AFTER_SEQ = "after-seq";
    private static final String COMPLETIONS = "completion-fingerprints";

    public static final class Cursor {
        public final String streamId;
        public final long afterSeq;

        private Cursor(String streamId, long afterSeq) {
            this.streamId = streamId;
            this.afterSeq = afterSeq;
        }
    }

    private final SharedPreferences preferences;

    public ReplyMonitorStore(Context context) {
        preferences = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    public synchronized boolean enabled() {
        return preferences.getBoolean(ENABLED, true);
    }

    public synchronized void setEnabled(boolean enabled) {
        preferences.edit().putBoolean(ENABLED, enabled).commit();
    }

    public synchronized boolean permissionPrompted() {
        return preferences.getBoolean(PERMISSION_PROMPTED, false);
    }

    public synchronized void markPermissionPrompted() {
        preferences.edit().putBoolean(PERMISSION_PROMPTED, true).commit();
    }

    public synchronized boolean overlayPrompted() {
        return preferences.getBoolean(OVERLAY_PROMPTED, false);
    }

    public synchronized void markOverlayPrompted() {
        preferences.edit().putBoolean(OVERLAY_PROMPTED, true).commit();
    }

    public synchronized Cursor cursor(String workstationId) {
        if (!sameWorkstation(workstationId)) return new Cursor("", 0);
        return new Cursor(
                preferences.getString(STREAM_ID, ""),
                Math.max(0, preferences.getLong(AFTER_SEQ, 0))
        );
    }

    /**
     * Reconciles current state after process restarts or stream reconnects.
     * The very first snapshot is a silent baseline; later changed completions
     * are returned for notification. A changed event stream also establishes a
     * new safe baseline because old sequence numbers cannot be replayed.
     */
    public synchronized List<Models.Agent> observeDashboard(
            String workstationId,
            Models.Dashboard dashboard
    ) {
        boolean sameWorkstation = sameWorkstation(workstationId);
        boolean initialized = sameWorkstation && preferences.getBoolean(INITIALIZED, false);
        String previousStream = sameWorkstation ? preferences.getString(STREAM_ID, "") : "";
        boolean streamChanged = !previousStream.isEmpty()
                && !dashboard.cursor.streamId.isEmpty()
                && !previousStream.equals(dashboard.cursor.streamId);
        JSONObject fingerprints = sameWorkstation ? readFingerprints() : new JSONObject();
        List<Models.Agent> completed = new ArrayList<>();
        Set<String> visibleAgentIds = new HashSet<>();
        for (Models.Agent agent : dashboard.agents) {
            visibleAgentIds.add(agent.id);
            String fingerprint = fingerprint(agent);
            if (fingerprint.isEmpty()) continue;
            String previous = fingerprints.optString(agent.id, "");
            if (!streamChanged && ReplyCompletionPolicy.shouldNotify(initialized, previous, fingerprint)) {
                completed.add(agent);
            }
            try {
                fingerprints.put(agent.id, fingerprint);
            } catch (Exception ignored) {
                // Valid Agent IDs and bounded fingerprints cannot fail JSON encoding.
            }
        }
        List<String> storedAgentIds = new ArrayList<>();
        Iterator<String> keys = fingerprints.keys();
        while (keys.hasNext()) storedAgentIds.add(keys.next());
        for (String key : storedAgentIds) {
            if (!visibleAgentIds.contains(key)) fingerprints.remove(key);
        }

        SharedPreferences.Editor edit = preferences.edit()
                .putString(WORKSTATION, workstationId)
                .putBoolean(INITIALIZED, true)
                .putString(COMPLETIONS, fingerprints.toString());
        if (!dashboard.cursor.streamId.isEmpty() && (!initialized || streamChanged || previousStream.isEmpty())) {
            edit.putString(STREAM_ID, dashboard.cursor.streamId)
                    .putLong(AFTER_SEQ, dashboard.cursor.latestSeq);
        }
        edit.commit();
        return completed;
    }

    /** Persists an event cursor before the caller emits any user-visible alert. */
    public synchronized boolean observeEvent(
            String workstationId,
            String streamId,
            long sequence,
            String agentId,
            String completionFingerprint
    ) {
        if (!sameWorkstation(workstationId)
                || !streamId.equals(preferences.getString(STREAM_ID, ""))) return false;
        long previousSequence = preferences.getLong(AFTER_SEQ, 0);
        if (sequence > 0 && sequence <= previousSequence) return false;
        JSONObject fingerprints = readFingerprints();
        String previous = agentId == null ? "" : fingerprints.optString(agentId, "");
        boolean notify = agentId != null && ReplyCompletionPolicy.shouldNotify(
                preferences.getBoolean(INITIALIZED, false),
                previous,
                completionFingerprint
        );
        if (agentId != null && completionFingerprint != null && !completionFingerprint.isEmpty()) {
            try {
                fingerprints.put(agentId, completionFingerprint);
            } catch (Exception ignored) {
                // Values are already bounded by the signed remote protocol.
            }
        }
        preferences.edit()
                .putLong(AFTER_SEQ, Math.max(previousSequence, sequence))
                .putString(COMPLETIONS, fingerprints.toString())
                .commit();
        return notify;
    }

    public synchronized void resetCursor(String workstationId, Models.EventCursor cursor) {
        preferences.edit()
                .putString(WORKSTATION, workstationId)
                .putBoolean(INITIALIZED, true)
                .putString(STREAM_ID, cursor.streamId)
                .putLong(AFTER_SEQ, cursor.latestSeq)
                .commit();
    }

    public synchronized void clearSessionState() {
        boolean enabled = enabled();
        boolean prompted = permissionPrompted();
        boolean overlayPrompted = overlayPrompted();
        preferences.edit().clear()
                .putBoolean(ENABLED, enabled)
                .putBoolean(PERMISSION_PROMPTED, prompted)
                .putBoolean(OVERLAY_PROMPTED, overlayPrompted)
                .commit();
    }

    private boolean sameWorkstation(String workstationId) {
        return workstationId != null
                && !workstationId.isEmpty()
                && workstationId.equals(preferences.getString(WORKSTATION, ""));
    }

    private JSONObject readFingerprints() {
        try {
            return new JSONObject(preferences.getString(COMPLETIONS, "{}"));
        } catch (Exception ignored) {
            return new JSONObject();
        }
    }

    public static String fingerprint(Models.Agent agent) {
        Models.Task task = agent.task;
        return ReplyCompletionPolicy.fingerprint(
                agent.status,
                task == null ? "" : task.id,
                task == null ? -1 : task.version,
                task == null ? agent.updatedAt : task.updatedAt
        );
    }
}
