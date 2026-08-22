package com.agentconsole.mobile.ui;

import java.util.Objects;

public final class TerminalScrollPolicy {
    public enum FrameUpdate { IGNORE, DEFER, APPLY }

    private TerminalScrollPolicy() {}

    public static FrameUpdate frameUpdate(
            boolean selectionModeActive,
            boolean textHasSelection,
            String currentContent,
            String nextContent
    ) {
        if (selectionModeActive || textHasSelection) return FrameUpdate.DEFER;
        return Objects.equals(currentContent, nextContent) ? FrameUpdate.IGNORE : FrameUpdate.APPLY;
    }

    public static boolean shouldFollowBottom(
            int scrollY,
            int viewportHeight,
            int contentHeight,
            int tolerancePx
    ) {
        int maximum = Math.max(0, contentHeight - Math.max(0, viewportHeight));
        return maximum - Math.max(0, scrollY) <= Math.max(0, tolerancePx);
    }

    public static int clampScrollY(int scrollY, int viewportHeight, int contentHeight) {
        int maximum = Math.max(0, contentHeight - Math.max(0, viewportHeight));
        return Math.min(Math.max(0, scrollY), maximum);
    }

    public static int targetScrollY(
            boolean followBottom,
            int oldScrollY,
            int viewportHeight,
            int measuredContentHeight
    ) {
        if (followBottom) return Math.max(0, measuredContentHeight - Math.max(0, viewportHeight));
        return clampScrollY(oldScrollY, viewportHeight, measuredContentHeight);
    }
}
