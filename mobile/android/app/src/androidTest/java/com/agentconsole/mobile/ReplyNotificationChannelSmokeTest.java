package com.agentconsole.mobile;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.service.notification.StatusBarNotification;

import androidx.test.core.app.ApplicationProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import com.agentconsole.mobile.data.Models;
import com.agentconsole.mobile.notifications.AgentReplyMonitorService;
import com.agentconsole.mobile.notifications.AgentReplyNotifications;

import org.junit.Test;
import org.junit.runner.RunWith;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;

@RunWith(AndroidJUnit4.class)
public final class ReplyNotificationChannelSmokeTest {
    @Test
    public void createsSilentMonitorAndAudibleNonBannerReplyChannels() throws Exception {
        Context context = ApplicationProvider.getApplicationContext();
        if (Build.VERSION.SDK_INT >= 33) {
            InstrumentationRegistry.getInstrumentation().getUiAutomation().grantRuntimePermission(
                    context.getPackageName(), Manifest.permission.POST_NOTIFICATIONS);
        }
        AgentReplyNotifications.ensureChannels(context);
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        assertNotNull(manager);

        NotificationChannel monitor = manager.getNotificationChannel(AgentReplyNotifications.CHANNEL_MONITOR);
        NotificationChannel replies = manager.getNotificationChannel(AgentReplyNotifications.CHANNEL_REPLIES);
        assertNotNull(monitor);
        assertNotNull(replies);
        assertEquals(NotificationManager.IMPORTANCE_LOW, monitor.getImportance());
        assertNull(monitor.getSound());
        assertEquals(NotificationManager.IMPORTANCE_DEFAULT, replies.getImportance());
        assertNotNull(replies.getSound());
        assertNull(manager.getNotificationChannel("agent_replies_v1"));

        ServiceInfo service = context.getPackageManager().getServiceInfo(
                new ComponentName(context, AgentReplyMonitorService.class), 0);
        assertFalse(service.exported);
        assertEquals(
                ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING,
                service.getForegroundServiceType() & ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING
        );

        AgentReplyNotifications.notifyReply(context, completedAgent());
        StatusBarNotification[] active = manager.getActiveNotifications();
        assertFalse(active.length == 0);
        StatusBarNotification latest = active[active.length - 1];
        assertEquals(
                "Reviewer 已回复",
                latest.getNotification().extras.getCharSequence("android.title").toString()
        );
        manager.cancelAll();
    }

    private static Models.Agent completedAgent() {
        return new Models.Agent(
                "agent-notification-test",
                "project-test",
                0,
                "Reviewer",
                "Reviewer",
                "codex",
                "codex",
                "",
                "#4f8cff",
                "completed",
                1234,
                "session-test",
                "reviewer",
                "2026-08-28T12:00:00Z",
                "2026-08-28T11:00:00Z",
                "/workspace",
                "",
                "",
                "first",
                "latest",
                "done",
                null,
                new Models.Capabilities(true, true, true, true, true, true, true, true)
        );
    }
}
