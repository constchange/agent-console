package com.agentconsole.mobile.ui;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

public final class MobileBackNavigationTest {
    @Test
    public void historyAndTerminalReturnToAgentIntroduction() {
        assertEquals(
                MobileBackNavigation.Destination.AGENT_INTRODUCTION,
                MobileBackNavigation.backTarget(MobileBackNavigation.Surface.HISTORY)
        );
        assertEquals(
                MobileBackNavigation.Destination.AGENT_INTRODUCTION,
                MobileBackNavigation.backTarget(MobileBackNavigation.Surface.LIVE_TERMINAL)
        );
    }

    @Test
    public void introductionReturnsDirectlyToRecentHome() {
        assertEquals(
                MobileBackNavigation.Destination.RECENT_HOME,
                MobileBackNavigation.backTarget(MobileBackNavigation.Surface.AGENT_INTRODUCTION)
        );
    }

    @Test
    public void recentHomeOpensDirectoryAndDirectoryReturnsHome() {
        assertEquals(
                MobileBackNavigation.Destination.WORKSTATION_DIRECTORY,
                MobileBackNavigation.backTarget(MobileBackNavigation.Surface.RECENT_HOME)
        );
        assertEquals(
                MobileBackNavigation.Destination.RECENT_HOME,
                MobileBackNavigation.backTarget(MobileBackNavigation.Surface.WORKSTATION_DIRECTORY)
        );
    }

    @Test
    public void workstationSelectionReturnsToDirectory() {
        assertEquals(
                MobileBackNavigation.Destination.WORKSTATION_DIRECTORY,
                MobileBackNavigation.backTarget(MobileBackNavigation.Surface.WORKSTATION_SELECTION)
        );
    }

    @Test
    public void unrelatedRootsHaveNoAppLevelParent() {
        assertEquals(
                MobileBackNavigation.Destination.NONE,
                MobileBackNavigation.backTarget(MobileBackNavigation.Surface.OTHER)
        );
    }
}
