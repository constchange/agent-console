package com.agentconsole.mobile.security;

import java.util.Arrays;

public final class Es256 {
    private Es256() {}

    public static byte[] derToP1363(byte[] der) {
        if (der == null || der.length < 8 || (der[0] & 0xff) != 0x30) {
            throw new IllegalArgumentException("Invalid ES256 signature.");
        }
        int[] sequenceLength = readLength(der, 1);
        int cursor = sequenceLength[1];
        if (sequenceLength[0] != der.length - cursor || cursor >= der.length || (der[cursor++] & 0xff) != 0x02) {
            throw new IllegalArgumentException("Invalid ES256 signature.");
        }
        int[] rLength = readLength(der, cursor);
        cursor = rLength[1];
        if (cursor + rLength[0] >= der.length) throw new IllegalArgumentException("Invalid ES256 signature.");
        byte[] r = Arrays.copyOfRange(der, cursor, cursor + rLength[0]);
        cursor += rLength[0];
        if ((der[cursor++] & 0xff) != 0x02) throw new IllegalArgumentException("Invalid ES256 signature.");
        int[] sLength = readLength(der, cursor);
        cursor = sLength[1];
        if (cursor + sLength[0] != der.length) throw new IllegalArgumentException("Invalid ES256 signature.");
        byte[] s = Arrays.copyOfRange(der, cursor, cursor + sLength[0]);
        byte[] result = new byte[64];
        writeUnsigned(r, result, 0);
        writeUnsigned(s, result, 32);
        return result;
    }

    private static int[] readLength(byte[] input, int offset) {
        if (offset >= input.length) throw new IllegalArgumentException("Invalid ES256 signature.");
        int first = input[offset] & 0xff;
        if ((first & 0x80) == 0) return new int[] { first, offset + 1 };
        int bytes = first & 0x7f;
        if (bytes < 1 || bytes > 2 || offset + bytes >= input.length) {
            throw new IllegalArgumentException("Invalid ES256 signature.");
        }
        int value = 0;
        for (int index = 0; index < bytes; index++) value = (value << 8) | (input[offset + 1 + index] & 0xff);
        return new int[] { value, offset + 1 + bytes };
    }

    private static void writeUnsigned(byte[] integer, byte[] output, int outputOffset) {
        int sourceOffset = 0;
        while (sourceOffset < integer.length - 1 && integer[sourceOffset] == 0) sourceOffset++;
        int length = integer.length - sourceOffset;
        if (length < 1 || length > 32) throw new IllegalArgumentException("Invalid ES256 integer.");
        System.arraycopy(integer, sourceOffset, output, outputOffset + 32 - length, length);
    }
}
