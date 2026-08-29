package com.agentconsole.mobile.notifications;

import android.app.Activity;
import android.app.ActivityOptions;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.text.TextUtils;
import android.util.Log;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.view.animation.DecelerateInterpolator;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import com.agentconsole.mobile.data.Models;

import java.lang.ref.WeakReference;
import java.util.ArrayDeque;

/** Small Steam-style reply cards for foreground and opted-in background display. */
public final class ReplyAchievementOverlay {
    private static final String LOG_TAG = "AgentReplyAchievement";
    private static final int MAX_PENDING = 8;
    private static final long VISIBLE_MILLIS = 3_800;
    private static final long DISMISS_WATCHDOG_MILLIS = 450;
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static final ArrayDeque<Popup> PENDING = new ArrayDeque<>();
    private static WeakReference<Activity> foregroundActivity = new WeakReference<>(null);
    private static View activeCard;
    private static Activity activeActivity;
    private static Popup activePopup;
    private static Runnable activeRemove;
    private static Runnable activeHide;
    private static Runnable activeDismissWatchdog;

    private static final class Popup {
        final Context application;
        final String agentId;
        final String agentName;
        final String provider;
        final int accent;

        Popup(Context application, String agentId, String agentName, String provider, int accent) {
            this.application = application;
            this.agentId = agentId;
            this.agentName = agentName;
            this.provider = provider;
            this.accent = accent;
        }
    }

    private ReplyAchievementOverlay() {}

    public static void attach(Activity activity) {
        runOnMain(() -> foregroundActivity = new WeakReference<>(activity));
    }

    public static void detach(Activity activity) {
        runOnMain(() -> {
            if (foregroundActivity.get() == activity) foregroundActivity = new WeakReference<>(null);
            // A ViewPropertyAnimator may never deliver its end action after
            // the Activity window becomes hidden or detached. Clear it now so
            // one foreground popup can never block every later background one.
            if (activeActivity == activity) {
                Popup interrupted = activePopup;
                if (interrupted != null && canDrawOverOtherApps(interrupted.application)) {
                    // Preserve the same reply when the user backgrounds the
                    // Activity during its animation. Clearing the foreground
                    // reference first makes finishActive() re-host this item
                    // in the authorized cross-app overlay immediately.
                    if (PENDING.size() >= MAX_PENDING) PENDING.removeLast();
                    PENDING.addFirst(interrupted);
                }
                finishActive(activeCard);
            }
        });
    }

    public static void show(Context context, Models.Agent agent) {
        Context application = context.getApplicationContext();
        Popup popup = new Popup(
                application,
                agent.id,
                agent.name == null || agent.name.isBlank() ? "Agent" : agent.name.trim(),
                providerName(agent.cli),
                providerAccent(agent.cli)
        );
        MAIN.post(() -> {
            Activity activity = usableActivity();
            if (activity == null && !canDrawOverOtherApps(application)) return;
            if (PENDING.size() >= MAX_PENDING) PENDING.removeFirst();
            PENDING.addLast(popup);
            showNext();
        });
    }

    public static boolean canDrawOverOtherApps(Context context) {
        return Settings.canDrawOverlays(context);
    }

    public static Intent settingsIntent(Context context) {
        return new Intent(
                Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                Uri.parse("package:" + context.getPackageName())
        );
    }

    private static void showNext() {
        if (activeCard != null || PENDING.isEmpty()) return;
        Popup popup = PENDING.removeFirst();
        Activity activity = usableActivity();
        if (activity != null && showInsideActivity(activity, popup)) {
            return;
        }
        if (canDrawOverOtherApps(popup.application) && showAboveOtherApps(popup)) {
            return;
        }
        showNext();
    }

    private static Activity usableActivity() {
        Activity activity = foregroundActivity.get();
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) return null;
        View decor = activity.getWindow() == null ? null : activity.getWindow().getDecorView();
        return decor != null
                && decor.isAttachedToWindow()
                && decor.getWindowVisibility() == View.VISIBLE
                ? activity
                : null;
    }

    private static boolean showInsideActivity(Activity activity, Popup popup) {
        View content = activity.findViewById(android.R.id.content);
        if (!(content instanceof FrameLayout host)) return false;
        View card = achievementCard(activity, popup);
        FrameLayout.LayoutParams params = new FrameLayout.LayoutParams(
                cardWidth(activity),
                ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.TOP | Gravity.START
        );
        params.leftMargin = dp(activity, 12);
        params.topMargin = statusBarHeight(activity) + dp(activity, 12);
        try {
            host.addView(card, params);
            beginPresentation(card, activity, popup, () -> {
                if (card.getParent() == host) host.removeView(card);
            });
            return true;
        } catch (RuntimeException error) {
            Log.w(LOG_TAG, "Could not show achievement inside the foreground Activity", error);
            return false;
        }
    }

    private static boolean showAboveOtherApps(Popup popup) {
        WindowManager manager = popup.application.getSystemService(WindowManager.class);
        if (manager == null) return false;
        View card = achievementCard(popup.application, popup);
        WindowManager.LayoutParams params = new WindowManager.LayoutParams(
                cardWidth(popup.application),
                WindowManager.LayoutParams.WRAP_CONTENT,
                WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                        | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL
                        | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
                PixelFormat.TRANSLUCENT
        );
        params.gravity = Gravity.TOP | Gravity.START;
        params.x = dp(popup.application, 12);
        params.y = statusBarHeight(popup.application) + dp(popup.application, 12);
        params.setTitle("Agent Console reply achievement");
        try {
            manager.addView(card, params);
            beginPresentation(card, null, popup, () -> {
                try {
                    manager.removeView(card);
                } catch (RuntimeException ignored) {
                    // Android can remove application overlays while permission or display state changes.
                }
            });
            return true;
        } catch (RuntimeException error) {
            Log.w(LOG_TAG, "Could not show achievement above other apps", error);
            return false;
        }
    }

    private static View achievementCard(Context context, Popup popup) {
        LinearLayout card = new LinearLayout(context);
        card.setOrientation(LinearLayout.HORIZONTAL);
        card.setGravity(Gravity.CENTER_VERTICAL);
        card.setPadding(dp(context, 12), dp(context, 10), dp(context, 14), dp(context, 10));
        card.setMinimumHeight(dp(context, 78));
        card.setElevation(dp(context, 12));
        card.setClickable(true);
        card.setFocusable(false);
        card.setContentDescription("Agent 回复成就：" + popup.agentName + " 已回复，点击打开实时终端");
        card.setOnClickListener(view -> openAgentTerminal(popup, card));
        GradientDrawable background = new GradientDrawable();
        background.setColor(Color.rgb(13, 21, 31));
        background.setCornerRadius(dp(context, 12));
        background.setStroke(dp(context, 1), popup.accent);
        card.setBackground(background);

        TextView badge = new TextView(context);
        badge.setText("◆");
        badge.setTextColor(popup.accent);
        badge.setTextSize(19);
        badge.setGravity(Gravity.CENTER);
        badge.setTypeface(Typeface.DEFAULT_BOLD);
        GradientDrawable badgeBackground = new GradientDrawable();
        badgeBackground.setShape(GradientDrawable.OVAL);
        badgeBackground.setColor(withAlpha(popup.accent, 32));
        badgeBackground.setStroke(dp(context, 1), withAlpha(popup.accent, 190));
        badge.setBackground(badgeBackground);
        card.addView(badge, new LinearLayout.LayoutParams(dp(context, 42), dp(context, 42)));

        LinearLayout copy = new LinearLayout(context);
        copy.setOrientation(LinearLayout.VERTICAL);
        LinearLayout.LayoutParams copyParams = new LinearLayout.LayoutParams(
                0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        copyParams.leftMargin = dp(context, 11);
        card.addView(copy, copyParams);

        TextView eyebrow = new TextView(context);
        eyebrow.setText("AGENT CONSOLE  ·  " + popup.provider);
        eyebrow.setTextColor(popup.accent);
        eyebrow.setTextSize(9);
        eyebrow.setTypeface(Typeface.create("sans", Typeface.BOLD));
        eyebrow.setLetterSpacing(0.08f);
        eyebrow.setSingleLine(true);
        copy.addView(eyebrow);

        TextView title = new TextView(context);
        title.setText(popup.agentName + " 已回复");
        title.setTextColor(Color.rgb(241, 246, 252));
        title.setTextSize(15);
        title.setTypeface(Typeface.create("sans", Typeface.BOLD));
        title.setSingleLine(true);
        title.setEllipsize(TextUtils.TruncateAt.END);
        LinearLayout.LayoutParams titleParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
        );
        titleParams.topMargin = dp(context, 3);
        copy.addView(title, titleParams);
        return card;
    }

    private static void beginPresentation(
            View card,
            Activity activity,
            Popup popup,
            Runnable remove
    ) {
        activeCard = card;
        activeActivity = activity;
        activePopup = popup;
        activeRemove = remove;
        float hiddenX = -dp(card.getContext(), 300);
        card.setAlpha(0f);
        card.setTranslationX(hiddenX);
        card.animate()
                .alpha(1f)
                .translationX(0f)
                .setDuration(260)
                .setInterpolator(new DecelerateInterpolator())
                .start();
        activeHide = () -> {
            if (activeCard != card) return;
            card.animate()
                    .alpha(0f)
                    .translationX(hiddenX)
                    .setDuration(230)
                    .withEndAction(() -> finishActive(card))
                    .start();
            // Window removal, Activity stop, and some vendor animation stacks
            // can suppress withEndAction. This independent timeout guarantees
            // that the global queue is released anyway.
            activeDismissWatchdog = () -> finishActive(card);
            MAIN.postDelayed(activeDismissWatchdog, DISMISS_WATCHDOG_MILLIS);
        };
        MAIN.postDelayed(activeHide, VISIBLE_MILLIS);
    }

    private static void finishActive(View expected) {
        if (expected == null || activeCard != expected) return;
        Runnable remove = activeRemove;
        Runnable hide = activeHide;
        Runnable watchdog = activeDismissWatchdog;
        activeCard = null;
        activeActivity = null;
        activePopup = null;
        activeRemove = null;
        activeHide = null;
        activeDismissWatchdog = null;
        if (hide != null) MAIN.removeCallbacks(hide);
        if (watchdog != null) MAIN.removeCallbacks(watchdog);
        expected.animate().cancel();
        try {
            if (remove != null) remove.run();
        } catch (RuntimeException error) {
            Log.w(LOG_TAG, "Could not remove reply achievement", error);
        }
        showNext();
    }

    private static void openAgentTerminal(Popup popup, View card) {
        if (activeCard != card) return;
        try {
            PendingIntent target = AgentReplyNotifications.openAgentTerminalIntent(
                    popup.application,
                    popup.agentId
            );
            ActivityOptions options = ActivityOptions.makeBasic();
            if (Build.VERSION.SDK_INT >= 36) {
                // This privilege is used only after the user taps our visible,
                // trusted overlay and targets our own explicit Activity.
                options.setPendingIntentBackgroundActivityStartMode(
                        ActivityOptions.MODE_BACKGROUND_ACTIVITY_START_ALLOW_ALWAYS
                );
            } else if (Build.VERSION.SDK_INT >= 34) {
                options.setPendingIntentBackgroundActivityStartMode(
                        ActivityOptions.MODE_BACKGROUND_ACTIVITY_START_ALLOWED
                );
            }
            target.send(popup.application, 0, null, null, null, null, options.toBundle());
        } catch (PendingIntent.CanceledException | RuntimeException error) {
            Log.w(LOG_TAG, "Could not open the completed Agent terminal", error);
        } finally {
            finishActive(card);
        }
    }

    private static void runOnMain(Runnable action) {
        if (Looper.myLooper() == Looper.getMainLooper()) action.run();
        else MAIN.post(action);
    }

    private static int cardWidth(Context context) {
        return Math.min(dp(context, 276), context.getResources().getDisplayMetrics().widthPixels - dp(context, 24));
    }

    private static int statusBarHeight(Context context) {
        int resource = context.getResources().getIdentifier("status_bar_height", "dimen", "android");
        return resource > 0 ? context.getResources().getDimensionPixelSize(resource) : dp(context, 24);
    }

    private static int dp(Context context, int value) {
        return Math.round(value * context.getResources().getDisplayMetrics().density);
    }

    private static int withAlpha(int color, int alpha) {
        return Color.argb(alpha, Color.red(color), Color.green(color), Color.blue(color));
    }

    private static String providerName(String cli) {
        if ("codex".equals(cli)) return "CODEX";
        if ("claude".equals(cli)) return "CLAUDE";
        if ("gemini".equals(cli)) return "GEMINI";
        if ("antigravity".equals(cli)) return "ANTIGRAVITY";
        return "AI CLI";
    }

    private static int providerAccent(String cli) {
        if ("claude".equals(cli)) return Color.rgb(231, 144, 91);
        if ("gemini".equals(cli) || "antigravity".equals(cli)) return Color.rgb(137, 119, 238);
        return Color.rgb(91, 206, 183);
    }
}
