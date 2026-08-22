package com.agentconsole.mobile.security;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.math.BigInteger;
import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.PrivateKey;
import java.security.Signature;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;
import java.util.Base64;
import java.util.UUID;

public final class DeviceIdentity {
    private static final String KEYSTORE = "AndroidKeyStore";
    private static final String KEY_ALIAS = "agent-console-mobile-device-v1";
    private static final String PREFS = "agent-console-device";
    private static final String DEVICE_ID = "device-id";

    private final String deviceId;
    private final PrivateKey privateKey;
    private final ECPublicKey publicKey;

    private DeviceIdentity(String deviceId, PrivateKey privateKey, ECPublicKey publicKey) {
        this.deviceId = deviceId;
        this.privateKey = privateKey;
        this.publicKey = publicKey;
    }

    public static DeviceIdentity getOrCreate(Context context) throws Exception {
        KeyStore keyStore = KeyStore.getInstance(KEYSTORE);
        keyStore.load(null);
        if (!keyStore.containsAlias(KEY_ALIAS)) {
            KeyPairGenerator generator = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, KEYSTORE);
            generator.initialize(new KeyGenParameterSpec.Builder(
                    KEY_ALIAS,
                    KeyProperties.PURPOSE_SIGN | KeyProperties.PURPOSE_VERIFY
            ).setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1"))
                    .setDigests(KeyProperties.DIGEST_SHA256)
                    .setUserAuthenticationRequired(false)
                    .build());
            generator.generateKeyPair();
        }
        KeyStore.PrivateKeyEntry entry = (KeyStore.PrivateKeyEntry) keyStore.getEntry(KEY_ALIAS, null);
        if (entry == null || !(entry.getCertificate().getPublicKey() instanceof ECPublicKey)) {
            throw new IllegalStateException("设备安全密钥不可用。");
        }
        SharedPreferences preferences = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String id = preferences.getString(DEVICE_ID, null);
        if (id == null) {
            id = UUID.randomUUID().toString();
            if (!preferences.edit().putString(DEVICE_ID, id).commit()) {
                throw new IllegalStateException("无法保存手机设备标识。");
            }
        }
        return new DeviceIdentity(id, entry.getPrivateKey(), (ECPublicKey) entry.getCertificate().getPublicKey());
    }

    public String deviceId() {
        return deviceId;
    }

    public JSONObject publicJwk() throws JSONException {
        return new JSONObject()
                .put("kty", "EC")
                .put("crv", "P-256")
                .put("x", base64Url(unsignedCoordinate(publicKey.getW().getAffineX())))
                .put("y", base64Url(unsignedCoordinate(publicKey.getW().getAffineY())))
                .put("ext", true)
                .put("key_ops", new JSONArray().put("verify"));
    }

    public String signCanonical(String canonical) throws Exception {
        Signature signer = Signature.getInstance("SHA256withECDSA");
        signer.initSign(privateKey);
        signer.update(canonical.getBytes(StandardCharsets.UTF_8));
        return base64Url(Es256.derToP1363(signer.sign()));
    }

    public static String base64Url(byte[] value) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(value);
    }

    private static byte[] unsignedCoordinate(BigInteger value) {
        byte[] source = value.toByteArray();
        byte[] result = new byte[32];
        int sourceOffset = source.length > 32 ? source.length - 32 : 0;
        int length = Math.min(source.length, 32);
        System.arraycopy(source, sourceOffset, result, 32 - length, length);
        return result;
    }
}
