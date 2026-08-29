package com.agentconsole.mobile.ui;

import java.util.ArrayList;
import java.util.List;

/** Literal, case-insensitive match ranges used by the selectable history text view. */
public final class HistorySearchPolicy {
    private HistorySearchPolicy() {}

    public static List<int[]> matchRanges(String text, String query) {
        List<int[]> matches = new ArrayList<>();
        if (text == null || query == null || query.isBlank() || query.length() > text.length()) return matches;
        int offset = 0;
        while (offset <= text.length() - query.length()) {
            int match = nextMatch(text, query, offset);
            if (match < 0) break;
            matches.add(new int[]{match, match + query.length()});
            offset = match + query.length();
        }
        return matches;
    }

    private static int nextMatch(String text, String query, int offset) {
        int last = text.length() - query.length();
        for (int index = offset; index <= last; index++) {
            if (text.regionMatches(true, index, query, 0, query.length())) return index;
        }
        return -1;
    }
}
