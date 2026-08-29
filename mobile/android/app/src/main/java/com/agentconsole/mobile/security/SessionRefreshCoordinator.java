package com.agentconsole.mobile.security;

import com.agentconsole.mobile.data.SessionConfig;
import com.agentconsole.mobile.network.AgentConsoleClient;

/** Serializes refresh-token rotation across the Activity and reply monitor service. */
public final class SessionRefreshCoordinator {
    private static final Object LOCK = new Object();

    private SessionRefreshCoordinator() {}

    public static SessionConfig ensureFresh(
            SecureSessionStore store,
            SessionConfig candidate,
            AgentConsoleClient client
    ) throws Exception {
        if (candidate == null) throw new IllegalStateException("手机尚未配对。");
        synchronized (LOCK) {
            SessionConfig stored = store.load();
            SessionConfig current = samePairing(stored, candidate) ? stored : candidate;
            SessionConfig fresh = client.ensureFresh(current);
            if (fresh != current) store.save(fresh);
            return fresh;
        }
    }

    private static boolean samePairing(SessionConfig left, SessionConfig right) {
        return left != null
                && left.workstationId.equals(right.workstationId)
                && left.deviceId.equals(right.deviceId)
                && left.gatewayBaseUrl.equals(right.gatewayBaseUrl);
    }
}
