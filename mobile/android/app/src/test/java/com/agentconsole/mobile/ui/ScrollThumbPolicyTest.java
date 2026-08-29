package com.agentconsole.mobile.ui;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public final class ScrollThumbPolicyTest {
    @Test
    public void hidesWhenAllTextFits() {
        ScrollThumbPolicy.Geometry geometry = ScrollThumbPolicy.geometry(600, 600, 0, 580, 36);
        assertFalse(geometry.visible);
    }

    @Test
    public void mapsContentPositionAcrossTheWholeTrack() {
        ScrollThumbPolicy.Geometry top = ScrollThumbPolicy.geometry(500, 1_000, 0, 480, 36);
        ScrollThumbPolicy.Geometry middle = ScrollThumbPolicy.geometry(500, 1_000, 250, 480, 36);
        ScrollThumbPolicy.Geometry bottom = ScrollThumbPolicy.geometry(500, 1_000, 500, 480, 36);
        assertTrue(top.visible);
        assertEquals(240, top.size);
        assertEquals(0, top.offset);
        assertEquals(120, middle.offset);
        assertEquals(240, bottom.offset);
    }

    @Test
    public void enforcesMinimumThumbWithoutLeavingTheTrack() {
        ScrollThumbPolicy.Geometry geometry = ScrollThumbPolicy.geometry(100, 10_000, 9_900, 300, 42);
        assertEquals(42, geometry.size);
        assertEquals(258, geometry.offset);
    }
}
