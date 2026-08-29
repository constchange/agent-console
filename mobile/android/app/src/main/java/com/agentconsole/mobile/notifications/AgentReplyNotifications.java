package com.agentconsole.mobile.notifications;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;

import com.agentconsole.mobile.R;
import com.agentconsole.mobile.data.Models;

/** Notification channels and privacy-safe reply records. Visual popups are app-owned achievements. */
public final class AgentReplyNotifications {
    public static final String CHANNEL_MONITOR = "agent_reply_monitor_v1";
    public static final String CHANNEL_REPLIES = "agent_reply_sound_v2";
    private static final String LEGACY_HEADS_UP_CHANNEL = "agent_replies_v1";
    public static final int MONITOR_NOTIFICATION_ID = 4_100;
    public static final String EXTRA_OPEN_AGENT_ID = "openAgentId";
    public static final String EXTRA_OPEN_AGENT_TERMINAL = "openAgentTerminal";

    private AgentReplyNotifications() {}

    public static void ensureChannels(Context context) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) return;

        NotificationChannel monitor = new NotificationChannel(
                CHANNEL_MONITOR,
                "Agent 回复后台监听",
                NotificationManager.IMPORTANCE_LOW
        );
        monitor.setDescription("保持与工作站的安全事件连接，以便在后台接收 Agent 完成提醒。");
        monitor.setSound(null, null);
        monitor.enableVibration(false);
        monitor.setShowBadge(false);
        manager.createNotificationChannel(monitor);

        // v1 deliberately used HIGH importance and therefore produced a
        // system heads-up banner. The app-owned top-left achievement replaces
        // that visual path, so remove the obsolete channel on upgrade.
        manager.deleteNotificationChannel(LEGACY_HEADS_UP_CHANNEL);

        NotificationChannel replies = new NotificationChannel(
                CHANNEL_REPLIES,
                "Agent 回复铃声（不弹系统横幅）",
                NotificationManager.IMPORTANCE_DEFAULT
        );
        replies.setDescription("Agent 得出新结果时播放铃声并保留通知栏记录；左上角提示由 Agent Console 自己显示。");
        Uri sound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
        AudioAttributes attributes = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_NOTIFICATION_EVENT)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build();
        replies.setSound(sound, attributes);
        replies.enableVibration(true);
        replies.setVibrationPattern(new long[]{0, 90, 70, 140});
        replies.enableLights(true);
        manager.createNotificationChannel(replies);
    }

    public static Notification monitorNotification(Context context, String status) {
        return new Notification.Builder(context, CHANNEL_MONITOR)
                .setSmallIcon(R.drawable.ic_agent_notification)
                .setContentTitle("Agent Console 回复监听")
                .setContentText(status)
                .setCategory(Notification.CATEGORY_SERVICE)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setShowWhen(false)
                .setVisibility(Notification.VISIBILITY_PRIVATE)
                .setContentIntent(openAppIntent(context, null, false, MONITOR_NOTIFICATION_ID))
                .build();
    }

    public static void notifyReply(Context context, Models.Agent agent) {
        ensureChannels(context);
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null || !manager.areNotificationsEnabled()) return;
        String provider = providerName(agent.cli);
        String title = agent.name + " 已回复";
        Notification notification = new Notification.Builder(context, CHANNEL_REPLIES)
                .setSmallIcon(R.drawable.ic_agent_notification)
                .setContentTitle(title)
                .setContentText(provider + " · 点击打开实时终端")
                .setCategory(Notification.CATEGORY_STATUS)
                .setAutoCancel(true)
                .setVisibility(Notification.VISIBILITY_PRIVATE)
                .setContentIntent(openAgentTerminalIntent(context, agent.id))
                .setGroup("agent-console-replies")
                .build();
        manager.notify("agent-reply:" + agent.id, notificationId(agent.id), notification);
        ReplyAchievementOverlay.show(context, agent);
    }

    public static boolean notificationsEnabled(Context context) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null || !manager.areNotificationsEnabled()) return false;
        NotificationChannel monitor = manager.getNotificationChannel(CHANNEL_MONITOR);
        NotificationChannel replies = manager.getNotificationChannel(CHANNEL_REPLIES);
        return (monitor == null || monitor.getImportance() != NotificationManager.IMPORTANCE_NONE)
                && (replies == null || replies.getImportance() != NotificationManager.IMPORTANCE_NONE);
    }

    public static Intent notificationSettingsIntent(Context context) {
        return new Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, context.getPackageName());
    }

    static PendingIntent openAgentTerminalIntent(Context context, String agentId) {
        return openAppIntent(context, agentId, true, notificationId(agentId));
    }

    private static PendingIntent openAppIntent(
            Context context,
            String agentId,
            boolean terminal,
            int requestCode
    ) {
        Intent intent = new Intent()
                .setClassName(context, context.getPackageName() + ".MainActivity")
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if (agentId != null) {
            intent.putExtra(EXTRA_OPEN_AGENT_ID, agentId);
            intent.putExtra(EXTRA_OPEN_AGENT_TERMINAL, terminal);
        }
        return PendingIntent.getActivity(
                context,
                requestCode,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    private static int notificationId(String agentId) {
        return 10_000 + Math.floorMod(agentId.hashCode(), 1_000_000);
    }

    private static String providerName(String cli) {
        if ("codex".equals(cli)) return "Codex";
        if ("claude".equals(cli)) return "Claude";
        if ("gemini".equals(cli)) return "Gemini";
        if ("antigravity".equals(cli)) return "Antigravity";
        return "AI CLI";
    }
}
