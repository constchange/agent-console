package com.agentconsole.mobile.ui;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;

import org.junit.Test;

import java.util.List;

public final class HistorySearchPolicyTest {
    @Test
    public void findsEveryNonOverlappingLiteralMatchCaseInsensitively() {
        List<int[]> matches = HistorySearchPolicy.matchRanges("Codex 回答 codex，CODEx 完成", "codex");
        assertEquals(3, matches.size());
        assertArrayEquals(new int[]{0, 5}, matches.get(0));
        assertArrayEquals(new int[]{9, 14}, matches.get(1));
        assertArrayEquals(new int[]{15, 20}, matches.get(2));
    }

    @Test
    public void treatsRegexCharactersLiterallyAndIgnoresBlankQueries() {
        List<int[]> matches = HistorySearchPolicy.matchRanges("a+b 与 a+b", "a+b");
        assertEquals(2, matches.size());
        assertEquals(0, HistorySearchPolicy.matchRanges("content", "  ").size());
    }
}
