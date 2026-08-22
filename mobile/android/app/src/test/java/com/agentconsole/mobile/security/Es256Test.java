package com.agentconsole.mobile.security;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertThrows;

import org.junit.Test;

public final class Es256Test {
    @Test
    public void convertsDerIntegersToFixedP1363Coordinates() {
        byte[] converted = Es256.derToP1363(new byte[] {
                0x30, 0x06,
                0x02, 0x01, 0x01,
                0x02, 0x01, 0x02,
        });
        assertEquals(64, converted.length);
        assertEquals(1, converted[31]);
        assertEquals(2, converted[63]);
    }

    @Test
    public void rejectsOversizedIntegers() {
        byte[] signature = new byte[40];
        signature[0] = 0x30;
        signature[1] = 38;
        signature[2] = 0x02;
        signature[3] = 33;
        signature[4] = 0x01;
        signature[37] = 0x02;
        signature[38] = 0x01;
        signature[39] = 0x01;
        assertThrows(IllegalArgumentException.class, () -> Es256.derToP1363(signature));
    }
}
