package com.agentconsole.mobile.ui;

/** Pure geometry for the multiline editor's framework-independent scrollbar thumb. */
public final class ScrollThumbPolicy {
    public static final class Geometry {
        public final boolean visible;
        public final int offset;
        public final int size;

        private Geometry(boolean visible, int offset, int size) {
            this.visible = visible;
            this.offset = offset;
            this.size = size;
        }
    }

    private ScrollThumbPolicy() {}

    public static Geometry geometry(
            int viewportSize,
            int contentSize,
            int scrollOffset,
            int trackSize,
            int minimumThumbSize
    ) {
        if (viewportSize <= 0 || contentSize <= viewportSize || trackSize <= 0) {
            return new Geometry(false, 0, 0);
        }
        int thumbSize = Math.max(
                Math.min(trackSize, minimumThumbSize),
                Math.round(trackSize * (viewportSize / (float) contentSize))
        );
        thumbSize = Math.min(trackSize, thumbSize);
        int maximumThumbOffset = Math.max(0, trackSize - thumbSize);
        int maximumContentOffset = Math.max(1, contentSize - viewportSize);
        int boundedContentOffset = Math.max(0, Math.min(maximumContentOffset, scrollOffset));
        int thumbOffset = Math.round(
                maximumThumbOffset * (boundedContentOffset / (float) maximumContentOffset)
        );
        return new Geometry(true, thumbOffset, thumbSize);
    }
}
