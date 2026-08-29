package com.agentconsole.mobile.ui;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public final class EdgeBackGesturePolicyTest {
    private static EdgeBackGesturePolicy policy() {
        return new EdgeBackGesturePolicy(32, 8, 72, 350, 900);
    }

    @Test
    public void acceptsDeliberateRightSwipeFromLeftEdge() {
        EdgeBackGesturePolicy policy = policy();
        policy.onDown(12, 200, 1_000);
        policy.onMove(38, 204, 1_100);
        assertTrue(policy.onUp(102, 210, 1_260));
    }

    @Test
    public void rejectsGestureThatStartsOutsideLeftEdge() {
        EdgeBackGesturePolicy policy = policy();
        policy.onDown(50, 200, 1_000);
        policy.onMove(150, 200, 1_100);
        assertFalse(policy.onUp(220, 200, 1_200));
    }

    @Test
    public void rejectsVerticalScrollAndShortHorizontalMovement() {
        EdgeBackGesturePolicy vertical = policy();
        vertical.onDown(10, 100, 1_000);
        vertical.onMove(18, 160, 1_120);
        assertFalse(vertical.onUp(25, 240, 1_240));

        EdgeBackGesturePolicy shortSwipe = policy();
        shortSwipe.onDown(10, 100, 1_000);
        shortSwipe.onMove(42, 103, 1_120);
        assertFalse(shortSwipe.onUp(68, 105, 1_220));
    }

    @Test
    public void rejectsLongPressSelectionDrag() {
        EdgeBackGesturePolicy policy = policy();
        policy.onDown(10, 100, 1_000);
        policy.onMove(12, 101, 1_500);
        policy.onMove(120, 102, 1_560);
        assertFalse(policy.onUp(150, 102, 1_620));
    }

    @Test
    public void cancelPreventsAStaleGestureFromNavigating() {
        EdgeBackGesturePolicy policy = policy();
        policy.onDown(10, 100, 1_000);
        policy.onMove(50, 100, 1_100);
        policy.cancel();
        assertFalse(policy.onUp(140, 100, 1_200));
    }

    @Test
    public void identifiesOnlyTheAgentIntroductionDashboard() {
        assertTrue(EdgeBackGesturePolicy.isAgentIntroductionDashboard(true, true));
        assertFalse(EdgeBackGesturePolicy.isAgentIntroductionDashboard(true, false));
        assertFalse(EdgeBackGesturePolicy.isAgentIntroductionDashboard(false, true));
    }

    @Test
    public void systemGestureInsetOwnsItsEdgeButNotTheAppFallbackStripBeyondIt() {
        assertTrue(EdgeBackGesturePolicy.isInsideSystemBackGestureRegion(0, 24));
        assertTrue(EdgeBackGesturePolicy.isInsideSystemBackGestureRegion(24, 24));
        assertFalse(EdgeBackGesturePolicy.isInsideSystemBackGestureRegion(25, 24));
        assertFalse(EdgeBackGesturePolicy.isInsideSystemBackGestureRegion(0, 0));
    }
}
