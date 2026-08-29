package com.agentconsole.mobile.network;

import android.os.Build;

import com.agentconsole.mobile.data.Models;
import com.agentconsole.mobile.data.SessionConfig;
import com.agentconsole.mobile.pairing.PairingPayload;
import com.agentconsole.mobile.security.DeviceIdentity;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.net.ConnectException;
import java.net.NoRouteToHostException;
import java.net.SocketException;
import java.net.SocketTimeoutException;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Locale;
import java.util.UUID;

import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLException;

public final class AgentConsoleClient {
    private static final int MAX_RESPONSE_BYTES = 1024 * 1024;
    private static final SecureRandom NONCE_RANDOM = new SecureRandom();

    public static final class PairingState {
        public final String status;
        public final String sas;
        public final String expiresAt;

        public PairingState(String status, String sas, String expiresAt) {
            this.status = status;
            this.sas = sas;
            this.expiresAt = expiresAt;
        }
    }

    public static final class ApiException extends Exception {
        public final int status;
        public final String code;

        public ApiException(int status, String code, String message) {
            super(message);
            this.status = status;
            this.code = code;
        }
    }

    public static final class ClientException extends Exception {
        public final String code;

        public ClientException(String code, String message, Throwable cause) {
            super(message, cause);
            this.code = code;
        }
    }

    public static final class StreamEvent {
        public final long sequence;
        public final String type;
        public final String taskId;
        public final int taskVersion;
        public final String status;
        public final String summary;
        public final boolean reset;
        public final String resetStreamId;
        public final long resetLatestSeq;

        private StreamEvent(
                long sequence,
                String type,
                String taskId,
                int taskVersion,
                String status,
                String summary,
                boolean reset,
                String resetStreamId,
                long resetLatestSeq
        ) {
            this.sequence = sequence;
            this.type = type;
            this.taskId = taskId;
            this.taskVersion = taskVersion;
            this.status = status;
            this.summary = summary;
            this.reset = reset;
            this.resetStreamId = resetStreamId;
            this.resetLatestSeq = resetLatestSeq;
        }
    }

    public static final class EventStream implements AutoCloseable {
        private static final int MAX_EVENT_CHARACTERS = 70 * 1024;
        private final HttpURLConnection connection;
        private final BufferedReader reader;
        private boolean closed;

        private EventStream(HttpURLConnection connection) throws IOException {
            this.connection = connection;
            reader = new BufferedReader(new InputStreamReader(connection.getInputStream(), StandardCharsets.UTF_8));
        }

        public StreamEvent next() throws Exception {
            StringBuilder data = new StringBuilder();
            while (!closed) {
                String line = reader.readLine();
                if (line == null) return data.length() == 0 ? null : parseStreamData(data.toString());
                if (line.length() > MAX_EVENT_CHARACTERS) {
                    throw new IOException("Remote event line exceeds its safe size.");
                }
                if (line.isEmpty()) {
                    if (data.length() == 0) continue;
                    return parseStreamData(data.toString());
                }
                if (!line.startsWith("data:")) continue;
                String value = line.substring(5);
                if (value.startsWith(" ")) value = value.substring(1);
                if (data.length() > 0) data.append('\n');
                data.append(value);
                if (data.length() > MAX_EVENT_CHARACTERS) {
                    throw new IOException("Remote event exceeds its safe size.");
                }
            }
            return null;
        }

        @Override
        public void close() {
            if (closed) return;
            closed = true;
            try {
                reader.close();
            } catch (IOException ignored) {
                // Disconnect below is the authoritative cancellation path.
            }
            connection.disconnect();
        }
    }

    public SessionConfig signIn(PairingPayload pairing, String email, String password, DeviceIdentity identity) throws Exception {
        JSONObject request = new JSONObject().put("email", email.trim().toLowerCase(Locale.ROOT)).put("password", password);
        JSONObject response;
        try {
            response = supabaseRequest(
                    pairing.supabaseUrl,
                    pairing.publishableKey,
                    "/auth/v1/token?grant_type=password",
                    request
            );
        } catch (ApiException error) {
            throw new ApiException(error.status, "AUTH_FAILED", "登录失败，请检查邮箱、密码和账号验证状态。");
        } catch (Exception error) {
            throw diagnostic("AUTH-CONNECT", "Agent Console App 无法连接 Supabase 登录服务", error);
        }
        try {
            String accessToken = requiredToken(response, "access_token", 16);
            // Supabase owns the refresh-token format and may change its encoded
            // length. Reject empty, oversized, or whitespace-bearing values,
            // but do not impose an undocumented client-side minimum length.
            String refreshToken = requiredToken(response, "refresh_token", 1);
            long expiresIn = Math.max(60, response.optLong("expires_in", 3600));
            return new SessionConfig(
                    pairing.gatewayBaseUrl,
                    pairing.workstationId,
                    identity.deviceId(),
                    pairing.supabaseUrl,
                    pairing.publishableKey,
                    accessToken,
                    refreshToken,
                    System.currentTimeMillis() / 1000L + expiresIn
            );
        } catch (JSONException error) {
            throw diagnostic("AUTH-RESPONSE", "Supabase 已响应登录，但 App 无法读取它签发的会话令牌", error);
        }
    }

    public SessionConfig refresh(SessionConfig session) throws Exception {
        JSONObject response;
        try {
            response = supabaseRequest(
                    session.supabaseUrl,
                    session.publishableKey,
                    "/auth/v1/token?grant_type=refresh_token",
                    new JSONObject().put("refresh_token", session.refreshToken)
            );
        } catch (ApiException error) {
            throw new ApiException(error.status, "SESSION_EXPIRED", "手机登录已过期，请重新配对登录。");
        } catch (Exception error) {
            throw diagnostic("REFRESH-CONNECT", "Agent Console App 无法刷新 Supabase 登录会话", error);
        }
        try {
            String accessToken = requiredToken(response, "access_token", 16);
            String refreshToken = response.has("refresh_token")
                    ? requiredToken(response, "refresh_token", 1)
                    : session.refreshToken;
            long expiresIn = Math.max(60, response.optLong("expires_in", 3600));
            return session.withTokens(accessToken, refreshToken, System.currentTimeMillis() / 1000L + expiresIn);
        } catch (JSONException error) {
            throw diagnostic("REFRESH-RESPONSE", "Supabase 已响应刷新请求，但 App 无法读取新会话", error);
        }
    }

    public SessionConfig ensureFresh(SessionConfig session) throws Exception {
        if (session.expiresAtEpochSeconds - System.currentTimeMillis() / 1000L > 90) return session;
        return refresh(session);
    }

    public PairingState claim(
            PairingPayload pairing,
            SessionConfig session,
            DeviceIdentity identity,
            String deviceName
    ) throws Exception {
        JSONObject body = new JSONObject()
                .put("deviceName", deviceName)
                .put("pairingId", pairing.pairingId)
                .put("publicJwk", identity.publicJwk())
                .put("secret", pairing.secret);
        try {
            JSONObject response = signedRequest(
                    "POST",
                    "/v1/pairings/" + pairing.pairingId + "/claim",
                    body,
                    session,
                    identity
            );
            return pairingState(response);
        } catch (ApiException error) {
            throw error;
        } catch (GeneralSecurityException error) {
            throw diagnostic("PAIR-SIGN", "手机设备密钥无法签署配对申请", error);
        } catch (JSONException error) {
            throw diagnostic("PAIR-RESPONSE", "Gateway 已响应配对申请，但 App 无法读取响应", error);
        } catch (Exception error) {
            throw diagnostic("PAIR-CONNECT", "Agent Console App 无法把配对申请提交到 Gateway", error);
        }
    }

    public PairingState pairingStatus(
            PairingPayload pairing,
            SessionConfig session,
            DeviceIdentity identity
    ) throws Exception {
        return pairingState(signedRequest(
                "GET",
                "/v1/pairings/" + pairing.pairingId + "/status",
                null,
                session,
                identity
        ));
    }

    public Models.Dashboard dashboard(SessionConfig session, DeviceIdentity identity) throws Exception {
        return Models.parseDashboard(signedRequest("GET", "/v1/dashboard", null, session, identity));
    }

    public EventStream openEventStream(
            SessionConfig session,
            DeviceIdentity identity,
            long afterSeq,
            String streamId
    ) throws Exception {
        if (afterSeq < 0) throw new IllegalArgumentException("事件游标无效。");
        String target = "/v1/events/stream?afterSeq=" + afterSeq + "&limit=100";
        if (streamId != null && !streamId.isEmpty()) {
            target += "&streamId=" + URLEncoder.encode(requireOpaqueId(streamId), StandardCharsets.UTF_8.name());
        }
        HttpURLConnection connection = openSignedConnection(
                "GET",
                target,
                new byte[0],
                session,
                identity,
                UUID.randomUUID().toString()
        );
        connection.setRequestProperty("Accept", "text/event-stream");
        connection.setReadTimeout(25_000);
        int status = connection.getResponseCode();
        if (status < 200 || status >= 300) {
            readJson(connection);
            throw new ApiException(status, "REMOTE_ERROR", "远程事件流连接失败。");
        }
        return new EventStream(connection);
    }

    public Models.AgentCreation createAgent(
            SessionConfig session,
            DeviceIdentity identity,
            String projectId,
            String name,
            String cli,
            String tmuxSession,
            String cwd,
            String goal,
            String note,
            String recoverySessionId,
            boolean autoStart
    ) throws Exception {
        String cleanName = name == null ? "" : name.trim();
        String cleanTmux = tmuxSession == null ? "" : tmuxSession.trim();
        String cleanCwd = cwd == null ? "" : cwd.trim();
        String cleanGoal = goal == null ? "" : goal.trim();
        String cleanNote = note == null ? "" : note.trim();
        String cleanRecoverySessionId = recoverySessionId == null ? "" : recoverySessionId.trim().toLowerCase(java.util.Locale.ROOT);
        if (cleanName.isEmpty() || cleanName.length() > 100) throw new IllegalArgumentException("Agent 名称无效。");
        if (!"codex".equals(cli) && !"claude".equals(cli) && !"gemini".equals(cli) && !"antigravity".equals(cli)) {
            throw new IllegalArgumentException("请选择有效的 AI CLI。");
        }
        if (!cleanTmux.isEmpty() && !cleanTmux.matches("^[a-zA-Z0-9_.-]{1,80}$")) {
            throw new IllegalArgumentException("tmux 名称只能包含英文字母、数字、点、短横线和下划线。");
        }
        if (cleanCwd.length() > 1000 || cleanGoal.length() > 4000 || cleanNote.length() > 4000) {
            throw new IllegalArgumentException("新建 Agent 的输入内容过长。");
        }
        if (!cleanRecoverySessionId.isEmpty() && !cleanRecoverySessionId.matches("^[a-f0-9-]{16,64}$")) {
            throw new IllegalArgumentException("恢复会话 UUID 格式无效。");
        }
        if (!cleanRecoverySessionId.isEmpty() && "gemini".equals(cli)) {
            throw new IllegalArgumentException("Gemini CLI 与 Antigravity 不共用会话 UUID，请留空后新建。");
        }
        JSONObject body = new JSONObject()
                .put("projectId", requireOpaqueId(projectId))
                .put("name", cleanName)
                .put("cli", cli)
                .put("tmuxSession", cleanTmux)
                .put("cwd", cleanCwd)
                .put("goal", cleanGoal)
                .put("note", cleanNote)
                .put("recoverySessionId", cleanRecoverySessionId)
                .put("autoStart", autoStart);
        return Models.parseAgentCreation(signedIdempotentRequest("POST", "/v1/agents", body, session, identity));
    }

    public Models.AgentUpdate updateAgent(
            SessionConfig session,
            DeviceIdentity identity,
            String agentId,
            String name,
            String displayName
    ) throws Exception {
        String cleanName = name == null ? "" : name.trim();
        String cleanDisplayName = displayName == null ? "" : displayName.trim();
        if (cleanName.isEmpty() || cleanName.length() > 100) {
            throw new IllegalArgumentException("Agent 名称不能为空，且不能超过 100 个字符。");
        }
        if (cleanDisplayName.isEmpty() || cleanDisplayName.length() > 120) {
            throw new IllegalArgumentException("显示名称不能为空，且不能超过 120 个字符。");
        }
        JSONObject body = new JSONObject()
                .put("name", cleanName)
                .put("displayName", cleanDisplayName);
        return Models.parseAgentUpdate(signedIdempotentRequest(
                "POST",
                "/v1/agents/" + requireOpaqueId(agentId) + "/settings",
                body,
                session,
                identity
        ));
    }

    public Models.AgentRemoval removeAgent(
            SessionConfig session,
            DeviceIdentity identity,
            String agentId
    ) throws Exception {
        return Models.parseAgentRemoval(signedIdempotentRequest(
                "POST",
                "/v1/agents/" + requireOpaqueId(agentId) + "/remove",
                new JSONObject(),
                session,
                identity
        ));
    }

    public Models.TerminalFrame terminalFrame(SessionConfig session, DeviceIdentity identity, String taskId) throws Exception {
        return Models.parseTerminalFrame(signedRequest(
                "GET",
                "/v1/tasks/" + requireOpaqueId(taskId) + "/terminal-frame",
                null,
                session,
                identity
        ));
    }

    public Models.HistoryPage history(
            SessionConfig session,
            DeviceIdentity identity,
            String agentId,
            String direction,
            String filter,
            String query,
            Long cursor,
            int limit
    ) throws Exception {
        if (limit < 1 || limit > 20) throw new IllegalArgumentException("历史记录页大小无效。");
        if (!"backward".equals(direction) && !"forward".equals(direction)) {
            throw new IllegalArgumentException("历史记录加载方向无效。");
        }
        if (!"all".equals(filter) && !"user".equals(filter)) {
            throw new IllegalArgumentException("历史记录筛选条件无效。");
        }
        String target = "/v1/agents/" + requireOpaqueId(agentId) + "/history?limit=" + limit
                + "&direction=" + direction + "&filter=" + filter;
        if (query != null && !query.isBlank()) {
            if (query.codePointCount(0, query.length()) > 120 || !query.equals(query.trim())) {
                throw new IllegalArgumentException("历史搜索关键词无效。");
            }
            target += "&query=" + URLEncoder.encode(query, StandardCharsets.UTF_8.name());
        }
        if (cursor != null) {
            if (cursor < 0) throw new IllegalArgumentException("历史记录游标无效。");
            target += "&cursor=" + cursor;
        }
        Exception lastError = null;
        for (int attempt = 0; attempt < 4; attempt++) {
            try {
                // Every retry is newly signed with a fresh nonce. GET is
                // read-only, so it is safe to retry after a dropped response.
                return Models.parseHistoryPage(signedRequest("GET", target, null, session, identity));
            } catch (ApiException error) {
                lastError = error;
                boolean transientStatus = error.status == 404 || error.status == 429
                        || error.status == 502 || error.status == 503 || error.status == 504;
                if (!transientStatus || attempt == 3) throw error;
            } catch (IOException error) {
                lastError = error;
                if (attempt == 3) throw error;
            } catch (JSONException error) {
                // A proxy can replace a transient 502 response with a small
                // HTML page, which is not valid Gateway JSON. GET remains safe
                // to sign again; a persistent schema problem still surfaces
                // after the bounded retry count.
                lastError = error;
                if (attempt == 3) throw error;
            }
            Thread.sleep(220L * (attempt + 1));
        }
        throw lastError == null ? new IOException("历史记录请求未完成。") : lastError;
    }

    public Models.MessageDocumentChunk messageDocument(
            SessionConfig session,
            DeviceIdentity identity,
            String agentId,
            String selector,
            int cursor
    ) throws Exception {
        if (selector == null || !("latest".equals(selector) || selector.matches("^history-[0-9]{1,16}$"))) {
            throw new IllegalArgumentException("消息排版标识无效。");
        }
        if (cursor < 0 || ("latest".equals(selector) && cursor != 0)) {
            throw new IllegalArgumentException("消息排版游标无效。");
        }
        String target = "/v1/agents/" + requireOpaqueId(agentId) + "/messages/" + selector;
        if (cursor > 0) target += "?cursor=" + cursor;

        Exception lastError = null;
        for (int attempt = 0; attempt < 4; attempt++) {
            try {
                return Models.parseMessageDocumentChunk(signedRequest("GET", target, null, session, identity));
            } catch (ApiException error) {
                lastError = error;
                boolean transientStatus = error.status == 404 || error.status == 429
                        || error.status == 502 || error.status == 503 || error.status == 504;
                if (!transientStatus || attempt == 3) throw error;
            } catch (IOException | JSONException error) {
                lastError = error;
                if (attempt == 3) throw error;
            }
            Thread.sleep(220L * (attempt + 1));
        }
        throw lastError == null ? new IOException("完整消息请求未完成。") : lastError;
    }

    public void recoverAgent(
            SessionConfig session,
            DeviceIdentity identity,
            String agentId
    ) throws Exception {
        // Recovery can create or respawn a tmux process. Reuse one durable
        // request ID across a lost/late HTTPS response so a phone retry can
        // never launch a second provider process.
        signedIdempotentRequest(
                "POST",
                "/v1/agents/" + requireOpaqueId(agentId) + "/recover",
                new JSONObject(),
                session,
                identity
        );
    }

    public void sendMessage(
            SessionConfig session,
            DeviceIdentity identity,
            String taskId,
            int expectedTaskVersion,
            String message
    ) throws Exception {
        if (message == null || message.trim().isEmpty()) throw new IllegalArgumentException("请输入要发送的命令。");
        if (message.getBytes(StandardCharsets.UTF_8).length > 8 * 1024) throw new IllegalArgumentException("输入内容不能超过 8 KiB。");
        signedRequest(
                "POST",
                "/v1/tasks/" + requireOpaqueId(taskId) + "/messages",
                new JSONObject().put("expectedTaskVersion", expectedTaskVersion).put("message", message),
                session,
                identity
        );
    }

    public void sendKey(
            SessionConfig session,
            DeviceIdentity identity,
            String taskId,
            int expectedTaskVersion,
            String key
    ) throws Exception {
        if (!"tab".equals(key)
                && !"enter".equals(key)
                && !"escape".equals(key)
                && (key == null || !key.matches("^ctrl:[a-z@\\[\\\\\\]\\^_?]$"))) {
            throw new IllegalArgumentException("不支持这个终端按键。");
        }
        signedRequest(
                "POST",
                "/v1/tasks/" + requireOpaqueId(taskId) + "/keys",
                new JSONObject().put("expectedTaskVersion", expectedTaskVersion).put("key", key),
                session,
                identity
        );
    }

    public void interrupt(
            SessionConfig session,
            DeviceIdentity identity,
            String taskId,
            int expectedTaskVersion
    ) throws Exception {
        signedRequest(
                "POST",
                "/v1/tasks/" + requireOpaqueId(taskId) + "/interrupt",
                new JSONObject().put("expectedTaskVersion", expectedTaskVersion),
                session,
                identity
        );
    }

    public void toggleHistory(
            SessionConfig session,
            DeviceIdentity identity,
            String taskId,
            int expectedTaskVersion
    ) throws Exception {
        signedRequest(
                "POST",
                "/v1/tasks/" + requireOpaqueId(taskId) + "/history-toggle",
                new JSONObject().put("expectedTaskVersion", expectedTaskVersion),
                session,
                identity
        );
    }

    private JSONObject signedRequest(
            String method,
            String target,
            JSONObject jsonBody,
            SessionConfig session,
            DeviceIdentity identity
    ) throws Exception {
        byte[] body = jsonBody == null ? new byte[0] : jsonBody.toString().getBytes(StandardCharsets.UTF_8);
        return signedRequestAttempt(method, target, body, session, identity, UUID.randomUUID().toString());
    }

    /**
     * Reuses one durable request ID if the network drops after a write. Core
     * will replay the saved response, report an in-progress attempt, or fail
     * closed as uncertain; it will never repeat a completed state mutation.
     */
    private JSONObject signedIdempotentRequest(
            String method,
            String target,
            JSONObject jsonBody,
            SessionConfig session,
            DeviceIdentity identity
    ) throws Exception {
        byte[] body = jsonBody == null ? new byte[0] : jsonBody.toString().getBytes(StandardCharsets.UTF_8);
        String requestId = UUID.randomUUID().toString();
        IOException lastNetworkError = null;
        for (int attempt = 0; attempt < 3; attempt++) {
            try {
                return signedRequestAttempt(method, target, body, session, identity, requestId);
            } catch (ApiException error) {
                if ("ACTION_IN_PROGRESS".equals(error.code) && attempt < 2) {
                    Thread.sleep(350L * (attempt + 1));
                    continue;
                }
                throw error;
            } catch (IOException error) {
                lastNetworkError = error;
                if (attempt < 2) {
                    Thread.sleep(350L * (attempt + 1));
                    continue;
                }
            }
        }
        throw lastNetworkError == null ? new IOException("Remote request could not be completed.") : lastNetworkError;
    }

    private JSONObject signedRequestAttempt(
            String method,
            String target,
            byte[] body,
            SessionConfig session,
            DeviceIdentity identity,
            String requestId
    ) throws Exception {
        return readJson(openSignedConnection(method, target, body, session, identity, requestId));
    }

    private HttpURLConnection openSignedConnection(
            String method,
            String target,
            byte[] body,
            SessionConfig session,
            DeviceIdentity identity,
            String requestId
    ) throws Exception {
        String authorization = "Bearer " + session.accessToken;
        String timestamp = Long.toString(System.currentTimeMillis() / 1000L);
        byte[] nonceBytes = new byte[24];
        NONCE_RANDOM.nextBytes(nonceBytes);
        String nonce = DeviceIdentity.base64Url(nonceBytes);
        String bodyHash = sha256(body);
        String canonical = String.join("\n",
                "AC1",
                method,
                target,
                session.workstationId,
                session.deviceId,
                requestId,
                timestamp,
                nonce,
                bodyHash,
                sha256(authorization.getBytes(StandardCharsets.UTF_8))
        );
        HttpURLConnection connection = openHttps(session.gatewayBaseUrl, target);
        connection.setRequestMethod(method);
        connection.setRequestProperty("Authorization", authorization);
        connection.setRequestProperty("X-AC-Protocol", "1");
        connection.setRequestProperty("X-AC-Workstation-Id", session.workstationId);
        connection.setRequestProperty("X-AC-Device-Id", session.deviceId);
        connection.setRequestProperty("X-AC-Request-Id", requestId);
        connection.setRequestProperty("X-AC-Timestamp", timestamp);
        connection.setRequestProperty("X-AC-Nonce", nonce);
        connection.setRequestProperty("X-AC-Body-Sha256", bodyHash);
        connection.setRequestProperty("X-AC-Signature", identity.signCanonical(canonical));
        if (body.length > 0) {
            connection.setDoOutput(true);
            connection.setFixedLengthStreamingMode(body.length);
            connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            connection.getOutputStream().write(body);
        }
        return connection;
    }

    static StreamEvent parseStreamData(String data) throws JSONException {
        JSONObject outer = new JSONObject(data);
        long sequence = Math.max(0, outer.optLong("seq", 0));
        String type = outer.optString("type", "");
        JSONObject payload = outer.optJSONObject("payload");
        if ("stream.reset".equals(type)) {
            return new StreamEvent(
                    sequence,
                    type,
                    "",
                    -1,
                    "",
                    "",
                    true,
                    payload == null ? "" : payload.optString("streamId", ""),
                    payload == null ? 0 : Math.max(0, payload.optLong("latestSeq", 0))
            );
        }
        return new StreamEvent(
                sequence,
                type,
                payload == null ? "" : payload.optString("taskId", ""),
                payload == null ? -1 : payload.optInt("taskVersion", -1),
                payload == null ? "" : payload.optString("status", ""),
                payload == null ? "" : payload.optString("summary", ""),
                false,
                "",
                0
        );
    }

    private static JSONObject supabaseRequest(String baseUrl, String key, String target, JSONObject body) throws Exception {
        HttpURLConnection connection = openHttps(baseUrl, target);
        byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
        connection.setRequestMethod("POST");
        connection.setRequestProperty("apikey", key);
        connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
        connection.setDoOutput(true);
        connection.setFixedLengthStreamingMode(bytes.length);
        connection.getOutputStream().write(bytes);
        return readJson(connection);
    }

    private static HttpURLConnection openHttps(String baseUrl, String target) throws Exception {
        URI base = URI.create(baseUrl);
        if (!"https".equals(base.getScheme()) || base.getHost() == null || base.getUserInfo() != null) {
            throw new IllegalArgumentException("远程服务必须使用 HTTPS。");
        }
        URL url = URI.create(baseUrl + target).toURL();
        if (!(url.openConnection() instanceof HttpsURLConnection connection)) {
            throw new IllegalArgumentException("远程服务必须使用 HTTPS。");
        }
        connection.setInstanceFollowRedirects(false);
        connection.setConnectTimeout(10_000);
        connection.setReadTimeout(20_000);
        connection.setUseCaches(false);
        connection.setRequestProperty("Accept", "application/json");
        connection.setRequestProperty("User-Agent", "AgentConsole-Mobile/0.3 Android/" + Build.VERSION.SDK_INT);
        return connection;
    }

    private static JSONObject readJson(HttpURLConnection connection) throws Exception {
        try {
            int status = connection.getResponseCode();
            InputStream stream = status >= 200 && status < 300 ? connection.getInputStream() : connection.getErrorStream();
            byte[] bytes = readBounded(stream);
            JSONObject json = bytes.length == 0 ? new JSONObject() : new JSONObject(new String(bytes, StandardCharsets.UTF_8));
            if (status < 200 || status >= 300) {
                JSONObject error = json.optJSONObject("error");
                String code = error == null ? "REMOTE_ERROR" : error.optString("code", "REMOTE_ERROR");
                String message = error == null ? "远程请求失败（HTTP " + status + "）。"
                        : error.optString("message", "远程请求失败（HTTP " + status + "）。");
                throw new ApiException(status, code, message);
            }
            return json;
        } finally {
            connection.disconnect();
        }
    }

    private static byte[] readBounded(InputStream stream) throws Exception {
        if (stream == null) return new byte[0];
        try (InputStream input = stream; ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192];
            int total = 0;
            int read;
            while ((read = input.read(buffer)) != -1) {
                total += read;
                if (total > MAX_RESPONSE_BYTES) throw new IllegalStateException("远程响应超过安全大小限制。");
                output.write(buffer, 0, read);
            }
            return output.toByteArray();
        }
    }

    private static PairingState pairingState(JSONObject response) throws JSONException {
        return new PairingState(
                response.getString("status"),
                response.getString("sas"),
                response.getString("expiresAt")
        );
    }

    private static String requiredToken(JSONObject response, String key, int minimumLength) throws JSONException {
        String value = response.getString(key);
        if (value.length() < minimumLength || value.length() > 8192 || value.chars().anyMatch(Character::isWhitespace)) {
            throw new JSONException("Authentication token is invalid.");
        }
        return value;
    }

    private static ClientException diagnostic(String code, String action, Throwable error) {
        return new ClientException(
                code,
                action + "（诊断码 " + code + "-" + failureKind(error) + "）。",
                error
        );
    }

    private static String failureKind(Throwable error) {
        if (error instanceof SSLException) return "TLS";
        if (error instanceof SocketTimeoutException) return "TIMEOUT";
        if (error instanceof NoRouteToHostException) return "NO-ROUTE";
        if (error instanceof ConnectException) return "CONNECT";
        if (error instanceof SocketException) return "SOCKET";
        if (error instanceof GeneralSecurityException) return "KEYSTORE";
        if (error instanceof JSONException) return "JSON";
        String name = error == null ? "UNKNOWN" : error.getClass().getSimpleName();
        return name.matches("[A-Za-z0-9]{1,40}") ? name.toUpperCase(Locale.ROOT) : "UNKNOWN";
    }

    private static String requireOpaqueId(String value) {
        if (value == null || !value.matches("^[a-zA-Z0-9_.:-]{1,160}$")) {
            throw new IllegalArgumentException("远程任务标识无效。");
        }
        return value;
    }

    private static String sha256(byte[] value) throws Exception {
        return DeviceIdentity.base64Url(MessageDigest.getInstance("SHA-256").digest(value));
    }
}
