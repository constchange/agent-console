package com.agentconsole.mobile.data;

import org.json.JSONException;
import org.json.JSONObject;

public final class SessionConfig {
    public final String gatewayBaseUrl;
    public final String workstationId;
    public final String deviceId;
    public final String supabaseUrl;
    public final String publishableKey;
    public final String accessToken;
    public final String refreshToken;
    public final long expiresAtEpochSeconds;

    public SessionConfig(
            String gatewayBaseUrl,
            String workstationId,
            String deviceId,
            String supabaseUrl,
            String publishableKey,
            String accessToken,
            String refreshToken,
            long expiresAtEpochSeconds
    ) {
        this.gatewayBaseUrl = gatewayBaseUrl;
        this.workstationId = workstationId;
        this.deviceId = deviceId;
        this.supabaseUrl = supabaseUrl;
        this.publishableKey = publishableKey;
        this.accessToken = accessToken;
        this.refreshToken = refreshToken;
        this.expiresAtEpochSeconds = expiresAtEpochSeconds;
    }

    public SessionConfig withTokens(String accessToken, String refreshToken, long expiresAtEpochSeconds) {
        return new SessionConfig(
                gatewayBaseUrl,
                workstationId,
                deviceId,
                supabaseUrl,
                publishableKey,
                accessToken,
                refreshToken,
                expiresAtEpochSeconds
        );
    }

    public JSONObject toJson() throws JSONException {
        return new JSONObject()
                .put("gatewayBaseUrl", gatewayBaseUrl)
                .put("workstationId", workstationId)
                .put("deviceId", deviceId)
                .put("supabaseUrl", supabaseUrl)
                .put("publishableKey", publishableKey)
                .put("accessToken", accessToken)
                .put("refreshToken", refreshToken)
                .put("expiresAtEpochSeconds", expiresAtEpochSeconds);
    }

    public static SessionConfig fromJson(JSONObject json) throws JSONException {
        return new SessionConfig(
                json.getString("gatewayBaseUrl"),
                json.getString("workstationId"),
                json.getString("deviceId"),
                json.getString("supabaseUrl"),
                json.getString("publishableKey"),
                json.getString("accessToken"),
                json.getString("refreshToken"),
                json.getLong("expiresAtEpochSeconds")
        );
    }
}
