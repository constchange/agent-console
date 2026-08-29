package com.agentconsole.mobile.notifications;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

import com.agentconsole.mobile.security.SecureSessionStore;

/** Restores an explicitly enabled reply monitor after reboot or app update. */
public final class ReplyMonitorBootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent == null ? "" : intent.getAction();
        if (!Intent.ACTION_BOOT_COMPLETED.equals(action)
                && !Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) return;
        ReplyMonitorStore store = new ReplyMonitorStore(context);
        if (!store.enabled()
                || !AgentReplyNotifications.notificationsEnabled(context)
                || new SecureSessionStore(context).load() == null) return;
        AgentReplyNotifications.ensureChannels(context);
        AgentReplyMonitorService.start(context);
    }
}
