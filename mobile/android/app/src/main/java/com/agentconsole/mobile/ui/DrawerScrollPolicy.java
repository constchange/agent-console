package com.agentconsole.mobile.ui;

/** Pure positioning math for centering a selected row in the workstation directory. */
public final class DrawerScrollPolicy {
    private DrawerScrollPolicy() {}

    public static int centeredOffset(int rowTop, int rowHeight, int viewportHeight, int contentHeight) {
        int safeRowTop = Math.max(0, rowTop);
        int safeRowHeight = Math.max(0, rowHeight);
        int safeViewportHeight = Math.max(0, viewportHeight);
        int safeContentHeight = Math.max(0, contentHeight);
        int maximum = Math.max(0, safeContentHeight - safeViewportHeight);
        long desired = (long) safeRowTop
                + safeRowHeight / 2L
                - safeViewportHeight / 2L;
        return (int) Math.max(0L, Math.min(desired, maximum));
    }
}
