package com.agentconsole.mobile.ui;

import android.content.Context;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.LinearLayout;
import android.widget.TextView;

public final class UiKit {
    public static final int BG = Color.rgb(9, 14, 22);
    public static final int PANEL = Color.rgb(18, 26, 38);
    public static final int PANEL_ALT = Color.rgb(24, 34, 48);
    public static final int BORDER = Color.rgb(48, 64, 82);
    public static final int TEXT = Color.rgb(235, 241, 248);
    public static final int MUTED = Color.rgb(151, 166, 183);
    public static final int ACCENT = Color.rgb(93, 173, 226);
    public static final int SUCCESS = Color.rgb(79, 190, 135);
    public static final int WARNING = Color.rgb(238, 178, 73);
    public static final int DANGER = Color.rgb(235, 103, 105);

    private UiKit() {}

    public static int dp(Context context, float value) {
        return Math.round(value * context.getResources().getDisplayMetrics().density);
    }

    public static TextView text(Context context, CharSequence value, float sizeSp, int color, int style) {
        TextView view = new TextView(context);
        view.setText(value);
        view.setTextSize(sizeSp);
        view.setTextColor(color);
        view.setTypeface(Typeface.create("sans", style));
        view.setGravity(Gravity.CENTER_VERTICAL);
        view.setIncludeFontPadding(false);
        return view;
    }

    public static TextView action(Context context, CharSequence value, boolean primary) {
        TextView view = text(context, value, 14, primary ? Color.rgb(6, 20, 31) : TEXT, Typeface.BOLD);
        view.setGravity(Gravity.CENTER);
        view.setMinHeight(dp(context, 48));
        view.setPadding(dp(context, 16), dp(context, 10), dp(context, 16), dp(context, 10));
        view.setBackground(background(primary ? ACCENT : PANEL_ALT, 12, primary ? ACCENT : BORDER, 1, context));
        view.setClickable(true);
        view.setFocusable(true);
        view.setForeground(context.getDrawable(android.R.drawable.list_selector_background));
        return view;
    }

    public static GradientDrawable background(int color, float radiusDp, int strokeColor, int strokeDp, Context context) {
        GradientDrawable drawable = new GradientDrawable();
        drawable.setColor(color);
        drawable.setCornerRadius(dp(context, radiusDp));
        if (strokeDp > 0) drawable.setStroke(dp(context, strokeDp), strokeColor);
        return drawable;
    }

    public static LinearLayout vertical(Context context) {
        LinearLayout layout = new LinearLayout(context);
        layout.setOrientation(LinearLayout.VERTICAL);
        return layout;
    }

    public static LinearLayout horizontal(Context context) {
        LinearLayout layout = new LinearLayout(context);
        layout.setOrientation(LinearLayout.HORIZONTAL);
        layout.setGravity(Gravity.CENTER_VERTICAL);
        return layout;
    }

    public static LinearLayout.LayoutParams margins(
            int width,
            int height,
            int left,
            int top,
            int right,
            int bottom,
            Context context
    ) {
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                width < 0 ? width : dp(context, width),
                height < 0 ? height : dp(context, height)
        );
        params.setMargins(dp(context, left), dp(context, top), dp(context, right), dp(context, bottom));
        return params;
    }

    public static void spacer(LinearLayout parent, int heightDp) {
        View view = new View(parent.getContext());
        parent.addView(view, new LinearLayout.LayoutParams(1, dp(parent.getContext(), heightDp)));
    }

    public static int safeColor(String color, int fallback) {
        try {
            return Color.parseColor(color);
        } catch (Exception ignored) {
            return fallback;
        }
    }

    public static void addDivider(LinearLayout parent, int insetDp) {
        View line = new View(parent.getContext());
        line.setBackgroundColor(BORDER);
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(parent.getContext(), 1));
        params.setMargins(dp(parent.getContext(), insetDp), dp(parent.getContext(), 8), dp(parent.getContext(), insetDp), dp(parent.getContext(), 8));
        parent.addView(line, params);
    }
}
