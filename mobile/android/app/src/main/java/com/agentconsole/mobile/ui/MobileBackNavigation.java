package com.agentconsole.mobile.ui;

/**
 * The app-level navigation contract shared by edge swipes and Android Back.
 * Keeping this mapping independent from Activity widgets makes every level
 * explicit and prevents History or Terminal from accidentally returning to
 * one another.
 */
public final class MobileBackNavigation {
    public enum Surface {
        RECENT_HOME,
        WORKSTATION_DIRECTORY,
        WORKSTATION_SELECTION,
        AGENT_INTRODUCTION,
        LIVE_TERMINAL,
        HISTORY,
        OTHER
    }

    public enum Destination {
        NONE,
        RECENT_HOME,
        WORKSTATION_DIRECTORY,
        AGENT_INTRODUCTION
    }

    private MobileBackNavigation() {}

    public static Destination backTarget(Surface surface) {
        if (surface == null) return Destination.NONE;
        return switch (surface) {
            case HISTORY, LIVE_TERMINAL -> Destination.AGENT_INTRODUCTION;
            case AGENT_INTRODUCTION, WORKSTATION_DIRECTORY -> Destination.RECENT_HOME;
            case RECENT_HOME, WORKSTATION_SELECTION -> Destination.WORKSTATION_DIRECTORY;
            case OTHER -> Destination.NONE;
        };
    }
}
