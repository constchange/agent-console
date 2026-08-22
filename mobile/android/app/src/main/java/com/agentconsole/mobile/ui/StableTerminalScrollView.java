package com.agentconsole.mobile.ui;

import android.content.Context;
import android.graphics.Rect;
import android.widget.ScrollView;

/**
 * A ScrollView for a selectable, continuously refreshed terminal transcript.
 *
 * TextView asks its ancestors to reveal the selection/focus rectangle whenever
 * it gains focus or moves a selection handle. For a transcript taller than the
 * viewport, the stock ScrollView interprets that request as a reason to jump to
 * another vertical position. The user still scrolls this view normally; only
 * descendant-initiated automatic focus scrolling is disabled.
 */
public final class StableTerminalScrollView extends ScrollView {
    public StableTerminalScrollView(Context context) {
        super(context);
    }

    @Override
    protected int computeScrollDeltaToGetChildRectOnScreen(Rect rect) {
        return 0;
    }
}
