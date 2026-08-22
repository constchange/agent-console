package com.agentconsole.mobile.pairing;

import java.net.URI;
import java.net.URLDecoder;
import java.io.UnsupportedEncodingException;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;

public final class PairingPayload {
    private static final Pattern UUID = Pattern.compile("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$");
    private static final Pattern SECRET = Pattern.compile("^[A-Za-z0-9_-]{43}$");

    public final String pairingId;
    public final String workstationId;
    public final String secret;
    public final String gatewayBaseUrl;
    public final String supabaseUrl;
    public final String publishableKey;

    private PairingPayload(
            String pairingId,
            String workstationId,
            String secret,
            String gatewayBaseUrl,
            String supabaseUrl,
            String publishableKey
    ) {
        this.pairingId = pairingId;
        this.workstationId = workstationId;
        this.secret = secret;
        this.gatewayBaseUrl = gatewayBaseUrl;
        this.supabaseUrl = supabaseUrl;
        this.publishableKey = publishableKey;
    }

    public static PairingPayload parse(String raw) {
        try {
            URI uri = URI.create(raw.trim());
            String path = uri.getPath();
            if (!"agent-console".equals(uri.getScheme()) || !"pair".equals(uri.getHost())
                    || (path != null && !path.isEmpty())) {
                throw new IllegalArgumentException("这不是 Agent Console 配对码。");
            }
            Map<String, String> query = parseQuery(uri.getRawQuery());
            if (!"1".equals(query.get("v"))) throw new IllegalArgumentException("配对协议版本不受支持。");
            String pairingId = required(query, "p");
            String workstationId = required(query, "w");
            String secret = required(query, "s");
            String gateway = normalizeHttpsUrl(required(query, "g"), "Gateway");
            String supabase = normalizeHttpsUrl(required(query, "u"), "Supabase");
            String key = required(query, "k");
            if (!UUID.matcher(pairingId).matches() || !UUID.matcher(workstationId).matches() || !SECRET.matcher(secret).matches()) {
                throw new IllegalArgumentException("配对码中的设备标识无效。");
            }
            String loweredKey = key.toLowerCase(Locale.ROOT);
            if (key.length() > 4096 || key.chars().anyMatch(Character::isWhitespace)
                    || loweredKey.startsWith("sb_secret_") || loweredKey.contains("service_role")) {
                throw new IllegalArgumentException("配对码中的公开认证配置无效。");
            }
            return new PairingPayload(
                    pairingId.toLowerCase(Locale.ROOT),
                    workstationId.toLowerCase(Locale.ROOT),
                    secret,
                    gateway,
                    supabase,
                    key
            );
        } catch (IllegalArgumentException error) {
            if (error.getMessage() != null && error.getMessage().endsWith("。")) throw error;
            throw new IllegalArgumentException("无法读取 Agent Console 配对码。", error);
        }
    }

    private static Map<String, String> parseQuery(String rawQuery) {
        if (rawQuery == null || rawQuery.length() > 12_000) throw new IllegalArgumentException("配对码缺少连接参数。");
        Map<String, String> result = new LinkedHashMap<>();
        for (String item : rawQuery.split("&")) {
            String[] parts = item.split("=", 2);
            if (parts.length != 2) throw new IllegalArgumentException("配对码参数不完整。");
            String name = decode(parts[0]);
            String value = decode(parts[1]);
            if (result.put(name, value) != null) throw new IllegalArgumentException("配对码包含重复参数。");
        }
        return result;
    }

    private static String decode(String value) {
        try {
            return URLDecoder.decode(value, StandardCharsets.UTF_8.name());
        } catch (UnsupportedEncodingException impossible) {
            throw new AssertionError(impossible);
        }
    }

    private static String required(Map<String, String> query, String name) {
        String value = query.get(name);
        if (value == null || value.isBlank()) throw new IllegalArgumentException("配对码缺少必要参数。");
        return value;
    }

    private static String normalizeHttpsUrl(String raw, String label) {
        URI uri = URI.create(raw);
        if (!"https".equals(uri.getScheme()) || uri.getHost() == null || uri.getUserInfo() != null
                || uri.getFragment() != null || uri.getQuery() != null) {
            throw new IllegalArgumentException(label + " 必须使用有效的 HTTPS 地址。");
        }
        String result = uri.toString();
        while (result.endsWith("/")) result = result.substring(0, result.length() - 1);
        return result;
    }
}
