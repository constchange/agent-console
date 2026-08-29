package com.agentconsole.mobile.ui;

/** Computes the extra bottom lift needed after the root already handles system bars. */
public final class ImeInsetPolicy {
    private ImeInsetPolicy() {}

    public static int additionalBottomLift(
            boolean edgeToEdge,
            boolean imeVisible,
            int imeBottom,
            int systemBarBottom
    ) {
        if (!edgeToEdge || !imeVisible) return 0;
        return Math.max(0, imeBottom - Math.max(0, systemBarBottom));
    }
}
