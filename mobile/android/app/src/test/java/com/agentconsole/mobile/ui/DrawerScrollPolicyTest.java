package com.agentconsole.mobile.ui;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

public final class DrawerScrollPolicyTest {
    @Test
    public void centersAMiddleAgentRow() {
        assertEquals(515, DrawerScrollPolicy.centeredOffset(700, 50, 420, 1_600));
    }

    @Test
    public void clampsAgentsNearTheTopAndBottom() {
        assertEquals(0, DrawerScrollPolicy.centeredOffset(40, 50, 420, 1_600));
        assertEquals(1_180, DrawerScrollPolicy.centeredOffset(1_540, 50, 420, 1_600));
    }

    @Test
    public void doesNotScrollWhenTheTreeFitsInTheViewport() {
        assertEquals(0, DrawerScrollPolicy.centeredOffset(120, 50, 500, 300));
    }
}
