package com.agentconsole.mobile.ui;

/** Pure bounds and progress checks for sparse provider-history scans. */
public final class HistoryScanPolicy {
    public static final int MAX_EMPTY_PAGES_PER_ACTION = 32;
    public static final long MAX_EMPTY_SCAN_BYTES_PER_ACTION = 16L * 1024L * 1024L;
    public static final long EMPTY_PAGE_DELAY_MILLIS = 125L;

    private HistoryScanPolicy() {}

    public static boolean shouldContinue(
            String direction,
            int entryCount,
            boolean hasMore,
            Long currentCursor,
            Long nextCursor,
            int pagesRead,
            long scannedBytes
    ) {
        if (entryCount > 0 || !hasMore || nextCursor == null) return false;
        if (pagesRead >= MAX_EMPTY_PAGES_PER_ACTION
                || scannedBytes >= MAX_EMPTY_SCAN_BYTES_PER_ACTION) return false;
        if (currentCursor == null) return true;
        return "backward".equals(direction)
                ? nextCursor < currentCursor
                : nextCursor > currentCursor;
    }
}
