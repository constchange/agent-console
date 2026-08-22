package com.agentconsole.mobile.pairing;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertThrows;

import org.junit.Test;

public final class PairingPayloadTest {
    @Test
    public void parsesCompleteDesktopPayload() {
        PairingPayload payload = PairingPayload.parse(
                "agent-console://pair?v=1"
                        + "&w=11111111-1111-4111-8111-111111111111"
                        + "&p=22222222-2222-4222-8222-222222222222"
                        + "&s=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
                        + "&g=https%3A%2F%2Fremote.example.test"
                        + "&u=https%3A%2F%2Fauth.example.test"
                        + "&k=sb_publishable_example"
        );
        assertEquals("https://remote.example.test", payload.gatewayBaseUrl);
        assertEquals("https://auth.example.test", payload.supabaseUrl);
        assertEquals("22222222-2222-4222-8222-222222222222", payload.pairingId);
    }

    @Test
    public void rejectsCleartextAndSecretProviderKeys() {
        String prefix = "agent-console://pair?v=1"
                + "&w=11111111-1111-4111-8111-111111111111"
                + "&p=22222222-2222-4222-8222-222222222222"
                + "&s=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
                + "&g=https%3A%2F%2Fremote.example.test";
        assertThrows(IllegalArgumentException.class, () -> PairingPayload.parse(
                prefix + "&u=http%3A%2F%2Fauth.example.test&k=sb_publishable_example"
        ));
        assertThrows(IllegalArgumentException.class, () -> PairingPayload.parse(
                prefix + "&u=https%3A%2F%2Fauth.example.test&k=sb_secret_example"
        ));
    }
}
