package com.agentconsole.mobile.ui;

/**
 * Pure gesture classifier for an app-level back swipe that starts at the left edge.
 * Android views stay outside this class so its rejection rules can be unit tested.
 */
public final class EdgeBackGesturePolicy {
    private final float edgeWidth;
    private final float touchSlop;
    private final float triggerDistance;
    private final long initialMotionDeadlineMs;
    private final long gestureDeadlineMs;

    private boolean tracking;
    private boolean motionStarted;
    private float startX;
    private float startY;
    private long startTimeMs;

    public EdgeBackGesturePolicy(
            float edgeWidth,
            float touchSlop,
            float triggerDistance,
            long initialMotionDeadlineMs,
            long gestureDeadlineMs
    ) {
        if (edgeWidth <= 0 || touchSlop <= 0 || triggerDistance <= touchSlop) {
            throw new IllegalArgumentException("Edge-back distance thresholds are invalid.");
        }
        if (initialMotionDeadlineMs <= 0 || gestureDeadlineMs < initialMotionDeadlineMs) {
            throw new IllegalArgumentException("Edge-back timing thresholds are invalid.");
        }
        this.edgeWidth = edgeWidth;
        this.touchSlop = touchSlop;
        this.triggerDistance = triggerDistance;
        this.initialMotionDeadlineMs = initialMotionDeadlineMs;
        this.gestureDeadlineMs = gestureDeadlineMs;
    }

    /** A dashboard filtered to one real Agent is its full introduction page. */
    public static boolean isAgentIntroductionDashboard(boolean dashboardVisible, boolean selectedAgentExists) {
        return dashboardVisible && selectedAgentExists;
    }

    /**
     * A positive system-gesture inset means Android or the device vendor owns
     * that edge strip. The app must wait for the system Back callback instead
     * of interpreting the same physical swipe from raw MotionEvents as well.
     */
    public static boolean isInsideSystemBackGestureRegion(float startX, int systemGestureLeftInsetPx) {
        return systemGestureLeftInsetPx > 0
                && startX >= 0
                && startX <= systemGestureLeftInsetPx;
    }

    public void onDown(float x, float y, long eventTimeMs) {
        cancel();
        if (x < 0 || x > edgeWidth) return;
        tracking = true;
        startX = x;
        startY = y;
        startTimeMs = eventTimeMs;
    }

    public void onMove(float x, float y, long eventTimeMs) {
        if (!tracking) return;
        long elapsed = Math.max(0, eventTimeMs - startTimeMs);
        float deltaX = x - startX;
        float deltaY = y - startY;
        float absoluteY = Math.abs(deltaY);
        float distanceSquared = deltaX * deltaX + deltaY * deltaY;

        if (!motionStarted && distanceSquared >= touchSlop * touchSlop) {
            // A selection drag starts only after Android's long-press delay. Do
            // not reinterpret that later movement as navigation.
            if (elapsed > initialMotionDeadlineMs) {
                cancel();
                return;
            }
            motionStarted = true;
        }
        if (elapsed > gestureDeadlineMs || deltaX < -touchSlop) {
            cancel();
            return;
        }
        if (motionStarted
                && absoluteY > touchSlop * 2f
                && absoluteY > Math.max(0f, deltaX) * 1.15f) {
            // Once the motion is clearly vertical, leave it to ScrollView.
            cancel();
        }
    }

    public boolean onUp(float x, float y, long eventTimeMs) {
        onMove(x, y, eventTimeMs);
        if (!tracking) return false;
        long elapsed = Math.max(0, eventTimeMs - startTimeMs);
        float deltaX = x - startX;
        float absoluteY = Math.abs(y - startY);
        boolean triggered = motionStarted
                && elapsed <= gestureDeadlineMs
                && deltaX >= triggerDistance
                && deltaX >= absoluteY * 1.25f;
        cancel();
        return triggered;
    }

    public void cancel() {
        tracking = false;
        motionStarted = false;
        startX = 0;
        startY = 0;
        startTimeMs = 0;
    }
}
