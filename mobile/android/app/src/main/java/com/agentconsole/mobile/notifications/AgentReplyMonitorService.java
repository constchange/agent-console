package com.agentconsole.mobile.notifications;

import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.util.Log;

import com.agentconsole.mobile.data.Models;
import com.agentconsole.mobile.data.SessionConfig;
import com.agentconsole.mobile.network.AgentConsoleClient;
import com.agentconsole.mobile.security.DeviceIdentity;
import com.agentconsole.mobile.security.SecureSessionStore;
import com.agentconsole.mobile.security.SessionRefreshCoordinator;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/** Maintains the signed workstation event stream while the app is backgrounded. */
public final class AgentReplyMonitorService extends Service {
    private static final String ACTION_START = "com.agentconsole.mobile.action.START_REPLY_MONITOR";
    private static final String ACTION_STOP = "com.agentconsole.mobile.action.STOP_REPLY_MONITOR";
    private static final String LOG_TAG = "AgentReplyMonitor";

    private final AtomicBoolean loopRunning = new AtomicBoolean(false);
    private final AtomicBoolean stopping = new AtomicBoolean(false);
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final AgentConsoleClient client = new AgentConsoleClient();
    private volatile AgentConsoleClient.EventStream activeStream;
    private SecureSessionStore sessionStore;
    private ReplyMonitorStore monitorStore;
    private DeviceIdentity identity;

    public static void start(Context context) {
        Intent intent = new Intent(context, AgentReplyMonitorService.class).setAction(ACTION_START);
        context.startForegroundService(intent);
    }

    public static void stop(Context context) {
        context.stopService(new Intent(context, AgentReplyMonitorService.class).setAction(ACTION_STOP));
    }

    @Override
    public void onCreate() {
        super.onCreate();
        AgentReplyNotifications.ensureChannels(this);
        sessionStore = new SecureSessionStore(this);
        monitorStore = new ReplyMonitorStore(this);
        try {
            identity = DeviceIdentity.getOrCreate(this);
        } catch (Exception error) {
            Log.e(LOG_TAG, "Device identity is unavailable", error);
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            stopMonitoring();
            return START_NOT_STICKY;
        }
        promoteToForeground("正在建立安全事件连接…");
        if (identity == null
                || !monitorStore.enabled()
                || !AgentReplyNotifications.notificationsEnabled(this)
                || sessionStore.load() == null) {
            stopMonitoring();
            return START_NOT_STICKY;
        }
        stopping.set(false);
        if (loopRunning.compareAndSet(false, true)) executor.execute(this::monitorLoop);
        return START_STICKY;
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onDestroy() {
        stopping.set(true);
        closeActiveStream();
        executor.shutdownNow();
        super.onDestroy();
    }

    private void monitorLoop() {
        int failures = 0;
        try {
            while (!stopping.get() && monitorStore.enabled()) {
                if (!AgentReplyNotifications.notificationsEnabled(this)) break;
                try {
                    SessionConfig session = sessionStore.load();
                    if (session == null) break;
                    session = SessionRefreshCoordinator.ensureFresh(sessionStore, session, client);
                    Models.Dashboard dashboard = client.dashboard(session, identity);
                    notifyCompletions(monitorStore.observeDashboard(session.workstationId, dashboard));
                    Map<String, Models.Agent> agentsByTask = agentsByTask(dashboard);
                    ReplyMonitorStore.Cursor cursor = monitorStore.cursor(session.workstationId);
                    if (cursor.streamId.isEmpty()) {
                        updateForeground("工作站暂不支持事件流，正在定时检查…");
                        failures = 0;
                        pause(30_000);
                        continue;
                    }

                    updateForeground("已连接，正在监听 Agent 回复");
                    failures = 0;
                    try (AgentConsoleClient.EventStream stream = client.openEventStream(
                            session,
                            identity,
                            cursor.afterSeq,
                            cursor.streamId
                    )) {
                        activeStream = stream;
                        AgentConsoleClient.StreamEvent event;
                        while (!stopping.get() && (event = stream.next()) != null) {
                            if (event.reset) {
                                monitorStore.resetCursor(
                                        session.workstationId,
                                        new Models.EventCursor(event.resetStreamId, 0, event.resetLatestSeq)
                                );
                                break;
                            }
                            Models.Agent agent = agentsByTask.get(event.taskId);
                            if (agent == null && "completed".equals(event.status)) {
                                Models.Dashboard refreshed = client.dashboard(session, identity);
                                notifyCompletions(monitorStore.observeDashboard(session.workstationId, refreshed));
                                agentsByTask = agentsByTask(refreshed);
                                agent = agentsByTask.get(event.taskId);
                            }
                            String fingerprint = ReplyCompletionPolicy.fingerprint(
                                    event.status,
                                    event.taskId,
                                    event.taskVersion,
                                    ""
                            );
                            boolean notify = monitorStore.observeEvent(
                                    session.workstationId,
                                    cursor.streamId,
                                    event.sequence,
                                    agent == null ? null : agent.id,
                                    fingerprint
                            );
                            if (notify && agent != null) AgentReplyNotifications.notifyReply(this, agent);
                        }
                    } finally {
                        activeStream = null;
                    }
                } catch (AgentConsoleClient.ApiException error) {
                    failures++;
                    if (error.status == 401 || "SESSION_EXPIRED".equals(error.code)) {
                        Log.w(LOG_TAG, "Reply monitor session expired", error);
                        break;
                    }
                    retryAfterFailure(failures, error);
                } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                    break;
                } catch (Exception error) {
                    failures++;
                    retryAfterFailure(failures, error);
                }
            }
        } finally {
            loopRunning.set(false);
            closeActiveStream();
            stopForeground(STOP_FOREGROUND_REMOVE);
            stopSelf();
        }
    }

    private void retryAfterFailure(int failures, Exception error) {
        Log.w(LOG_TAG, "Reply event stream failed; retrying", error);
        long delay = Math.min(60_000, 4_000L * Math.max(1, failures));
        updateForeground("连接有波动，" + Math.max(4, delay / 1_000) + " 秒后重试");
        try {
            pause(delay);
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            stopping.set(true);
        }
    }

    private void pause(long milliseconds) throws InterruptedException {
        if (stopping.get()) return;
        Thread.sleep(milliseconds);
    }

    private void notifyCompletions(List<Models.Agent> agents) {
        for (Models.Agent agent : agents) AgentReplyNotifications.notifyReply(this, agent);
    }

    private static Map<String, Models.Agent> agentsByTask(Models.Dashboard dashboard) {
        Map<String, Models.Agent> result = new HashMap<>();
        for (Models.Agent agent : dashboard.agents) {
            if (agent.task != null && !agent.task.id.isEmpty()) result.put(agent.task.id, agent);
        }
        return result;
    }

    private void promoteToForeground(String status) {
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(
                    AgentReplyNotifications.MONITOR_NOTIFICATION_ID,
                    AgentReplyNotifications.monitorNotification(this, status),
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING
            );
        } else {
            startForeground(
                    AgentReplyNotifications.MONITOR_NOTIFICATION_ID,
                    AgentReplyNotifications.monitorNotification(this, status)
            );
        }
    }

    private void updateForeground(String status) {
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager != null) {
            manager.notify(
                    AgentReplyNotifications.MONITOR_NOTIFICATION_ID,
                    AgentReplyNotifications.monitorNotification(this, status)
            );
        }
    }

    private void closeActiveStream() {
        AgentConsoleClient.EventStream stream = activeStream;
        activeStream = null;
        if (stream != null) stream.close();
    }

    private void stopMonitoring() {
        stopping.set(true);
        closeActiveStream();
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
    }
}
