package com.agentconsole.mobile.ui;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public final class SingleDocumentCachePolicyTest {
    @Test
    public void reusesOnlyTheSameDocumentAndDiscardsOnSwitch() {
        SingleDocumentCachePolicy policy = new SingleDocumentCachePolicy();
        assertTrue(policy.select("agent-1:history-10"));
        long firstGeneration = policy.generation();

        assertFalse(policy.select("agent-1:history-10"));
        assertTrue(policy.matches("agent-1:history-10"));
        assertTrue(firstGeneration == policy.generation());

        assertTrue(policy.select("agent-1:history-20"));
        assertFalse(policy.matches("agent-1:history-10"));
        assertTrue(policy.matches("agent-1:history-20"));
        assertTrue(policy.generation() > firstGeneration);
    }
}
