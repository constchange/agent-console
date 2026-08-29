package com.agentconsole.mobile.ui;

/**
 * Identity-only policy for the mobile document viewer.
 *
 * <p>The viewer may retain exactly one compiled WebView. Reopening the same
 * document preserves that instance and its scroll position. Selecting a
 * different message advances the generation and requires the old instance to
 * be destroyed before the new one is compiled.</p>
 */
public final class SingleDocumentCachePolicy {
    private String key;
    private long generation;

    public boolean matches(String candidate) {
        return key != null && key.equals(candidate);
    }

    /** @return true when an existing cached document must be discarded. */
    public boolean select(String candidate) {
        if (candidate == null || candidate.isBlank()) {
            throw new IllegalArgumentException("Document cache key is required.");
        }
        if (matches(candidate)) return false;
        key = candidate;
        generation += 1;
        return true;
    }

    public long generation() {
        return generation;
    }

    public void clear() {
        if (key == null) return;
        key = null;
        generation += 1;
    }
}
