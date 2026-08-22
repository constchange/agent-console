package com.agentconsole.mobile.ui;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public final class TerminalScrollPolicyTest {
    @Test
    public void skipsIdenticalFramesAndDefersChangesDuringSelection() {
        assertEquals(
                TerminalScrollPolicy.FrameUpdate.IGNORE,
                TerminalScrollPolicy.frameUpdate(false, false, "same", "same")
        );
        assertEquals(
                TerminalScrollPolicy.FrameUpdate.DEFER,
                TerminalScrollPolicy.frameUpdate(true, false, "old", "new")
        );
        assertEquals(
                TerminalScrollPolicy.FrameUpdate.DEFER,
                TerminalScrollPolicy.frameUpdate(false, true, "old", "new")
        );
        assertEquals(
                TerminalScrollPolicy.FrameUpdate.APPLY,
                TerminalScrollPolicy.frameUpdate(false, false, "old", "new")
        );
    }

    @Test
    public void followsWhenViewportWasAtOrNearBottom() {
        assertTrue(TerminalScrollPolicy.shouldFollowBottom(600, 400, 1000, 48));
        assertTrue(TerminalScrollPolicy.shouldFollowBottom(570, 400, 1000, 48));
        assertFalse(TerminalScrollPolicy.shouldFollowBottom(500, 400, 1000, 48));
    }

    @Test
    public void initialShortFrameCountsAsBottom() {
        assertTrue(TerminalScrollPolicy.shouldFollowBottom(0, 600, 120, 48));
    }

    @Test
    public void preservesManualReadingPositionWithinNewBounds() {
        assertEquals(420, TerminalScrollPolicy.clampScrollY(420, 400, 1200));
        assertEquals(600, TerminalScrollPolicy.clampScrollY(900, 400, 1000));
        assertEquals(0, TerminalScrollPolicy.clampScrollY(-20, 400, 1000));
    }

    @Test
    public void computesBottomFromTheNewMeasuredHeight() {
        assertEquals(1000, TerminalScrollPolicy.targetScrollY(true, 600, 400, 1400));
        assertEquals(420, TerminalScrollPolicy.targetScrollY(false, 420, 400, 1400));
        assertEquals(0, TerminalScrollPolicy.targetScrollY(true, 0, 600, 120));
    }
}
