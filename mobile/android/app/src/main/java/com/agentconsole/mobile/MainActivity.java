package com.agentconsole.mobile;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.AlertDialog;
import android.app.Dialog;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Typeface;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.text.Editable;
import android.text.InputType;
import android.text.InputFilter;
import android.text.Selection;
import android.text.Spannable;
import android.text.SpannableString;
import android.text.style.BackgroundColorSpan;
import android.text.style.ForegroundColorSpan;
import android.text.TextWatcher;
import android.util.Log;
import android.text.method.PasswordTransformationMethod;
import android.view.Gravity;
import android.view.ActionMode;
import android.view.Menu;
import android.view.MenuItem;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.ViewTreeObserver;
import android.view.ViewConfiguration;
import android.view.Window;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.widget.EditText;
import android.widget.CheckBox;
import android.widget.FrameLayout;
import android.widget.HorizontalScrollView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.Space;
import android.widget.TextView;
import android.widget.Toast;

import androidx.activity.ComponentActivity;
import androidx.activity.ComponentDialog;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.camera.core.CameraSelector;
import androidx.camera.core.ImageAnalysis;
import androidx.camera.core.ImageProxy;
import androidx.camera.core.Preview;
import androidx.camera.lifecycle.ProcessCameraProvider;
import androidx.camera.view.PreviewView;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;

import com.agentconsole.mobile.data.Models;
import com.agentconsole.mobile.data.PreviewData;
import com.agentconsole.mobile.data.RecentAgentStore;
import com.agentconsole.mobile.data.SessionConfig;
import com.agentconsole.mobile.network.AgentConsoleClient;
import com.agentconsole.mobile.notifications.AgentReplyMonitorService;
import com.agentconsole.mobile.notifications.AgentReplyNotifications;
import com.agentconsole.mobile.notifications.ReplyAchievementOverlay;
import com.agentconsole.mobile.notifications.ReplyMonitorStore;
import com.agentconsole.mobile.pairing.PairingPayload;
import com.agentconsole.mobile.security.DeviceIdentity;
import com.agentconsole.mobile.security.SecureSessionStore;
import com.agentconsole.mobile.security.SessionRefreshCoordinator;
import com.agentconsole.mobile.ui.BackCommitGuard;
import com.agentconsole.mobile.ui.DrawerScrollPolicy;
import com.agentconsole.mobile.ui.EdgeBackGesturePolicy;
import com.agentconsole.mobile.ui.HistoryScanPolicy;
import com.agentconsole.mobile.ui.HistorySearchPolicy;
import com.agentconsole.mobile.ui.ImeInsetPolicy;
import com.agentconsole.mobile.ui.MarkdownDocumentViewer;
import com.agentconsole.mobile.ui.MobileBackNavigation;
import com.agentconsole.mobile.ui.RecentAgentPolicy;
import com.agentconsole.mobile.ui.ScrollThumbPolicy;
import com.agentconsole.mobile.ui.TerminalScrollPolicy;
import com.agentconsole.mobile.ui.StableTerminalScrollView;
import com.agentconsole.mobile.ui.UiKit;
import com.agentconsole.mobile.ui.VisiblePollingPolicy;
import com.google.mlkit.vision.barcode.BarcodeScanner;
import com.google.mlkit.vision.barcode.BarcodeScannerOptions;
import com.google.mlkit.vision.barcode.BarcodeScanning;
import com.google.mlkit.vision.barcode.common.Barcode;
import com.google.mlkit.vision.common.InputImage;

import java.net.SocketTimeoutException;
import java.net.UnknownHostException;
import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

@androidx.camera.core.ExperimentalGetImage
public final class MainActivity extends ComponentActivity {
    private enum Screen { ONBOARDING, PAIRING, DASHBOARD, CREATE_AGENT, TERMINAL, HISTORY, LOADING }

    @FunctionalInterface
    private interface IoOperation<T> { T run() throws Exception; }

    private static final class LoadedMessageDocument {
        final String messageId;
        final String role;
        final String timestamp;
        final String fingerprint;
        final String content;

        LoadedMessageDocument(String messageId, String role, String timestamp, String fingerprint, String content) {
            this.messageId = messageId;
            this.role = role;
            this.timestamp = timestamp;
            this.fingerprint = fingerprint;
            this.content = content;
        }
    }

    private static final DateTimeFormatter SHORT_TIME = DateTimeFormatter.ofPattern("MM-dd HH:mm", Locale.SIMPLIFIED_CHINESE)
            .withZone(ZoneId.systemDefault());
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final ExecutorService cameraIo = Executors.newSingleThreadExecutor();
    private final AtomicBoolean scannerFrameInFlight = new AtomicBoolean(false);
    private final AtomicBoolean scannerResultDelivered = new AtomicBoolean(false);
    private final AgentConsoleClient client = new AgentConsoleClient();
    private final BackCommitGuard backCommitGuard = new BackCommitGuard(300);

    private FrameLayout root;
    private SecureSessionStore sessionStore;
    private RecentAgentStore recentAgentStore;
    private DeviceIdentity identity;
    private SessionConfig session;
    private Models.Dashboard dashboard;
    private Models.Agent terminalAgent;
    private Screen screen = Screen.LOADING;
    private int screenGeneration = 0;
    private boolean activityVisible;
    private int visibilityGeneration;
    private boolean previewMode;
    private boolean dashboardRefreshInFlight;
    private int dashboardRefreshFailures;
    private String selectedGroupId;
    private String selectedProjectId;
    private String selectedAgentId;
    private boolean showAllAgents;
    private LinearLayout dashboardBody;
    private ScrollView dashboardScroll;
    private TextView dashboardConnectionView;
    private TextView terminalFrameView;
    private TextView terminalStateView;
    private View terminalLatestReplyBar;
    private TextView terminalLatestReplyView;
    private String terminalTaskStatus = "";
    private int terminalTaskVersion;
    private ScrollView terminalVerticalScroll;
    private boolean terminalFrameLoaded;
    private boolean terminalFollowBottom;
    private boolean terminalApplyingFrame;
    private boolean terminalSelectionActive;
    private String terminalPendingFrameContent;
    private View terminalScrollSyncOwner;
    private ViewTreeObserver.OnPreDrawListener terminalScrollSyncListener;
    private EditText terminalInput;
    private TextView terminalCtrlView;
    private boolean terminalCtrlLatched;
    private boolean terminalWriteInFlight;
    private FrameLayout multilineTerminalOverlay;
    private EditText multilineTerminalInput;
    private boolean multilineTerminalSelectionActive;
    private String previewTerminalSuffix = "";
    private Models.Agent historyAgent;
    private ScrollView historyScroll;
    private LinearLayout historyBody;
    private TextView historyStateView;
    private TextView historyLoadMoreView;
    private final List<Models.HistoryEntry> historyEntries = new ArrayList<>();
    private Long historyCursor;
    private String historyDirection = "backward";
    private String historyFilter = "all";
    private String historyQuery = "";
    private int historyLoadEpoch;
    private long historySourceBytes;
    private long historyLastScannedBytes;
    private int historyLastAddedEntries;
    private boolean historyLoading;
    private boolean historyPageLoaded;
    private boolean historyHasMore;
    private boolean historyWindowTrimmed;
    private String historyError = "";
    private boolean historyRetryMore;
    private ActivityResultLauncher<String> cameraPermissionLauncher;
    private ActivityResultLauncher<String> notificationPermissionLauncher;
    private Dialog scannerDialog;
    private ProcessCameraProvider scannerCameraProvider;
    private BarcodeScanner scannerBarcodeClient;
    private EdgeBackGesturePolicy edgeBackGesture;
    private int systemGestureLeftInsetPx;
    private ReplyMonitorStore replyMonitorStore;
    private String pendingNotificationAgentId;
    private boolean pendingNotificationOpenTerminal;
    private boolean awaitingOverlaySettings;
    private MarkdownDocumentViewer markdownDocumentViewer;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        edgeBackGesture = newEdgeBackGesturePolicy();
        cameraPermissionLauncher = registerForActivityResult(
                new ActivityResultContracts.RequestPermission(),
                granted -> {
                    if (granted && screen == Screen.ONBOARDING) showQrScanner();
                    else if (!granted) toast("未获得相机权限，请改用粘贴配对内容。");
                }
        );
        notificationPermissionLauncher = registerForActivityResult(
                new ActivityResultContracts.RequestPermission(),
                granted -> {
                    if (replyMonitorStore == null) return;
                    if (granted) {
                        replyMonitorStore.setEnabled(true);
                        startReplyMonitor(false);
                        toast("Agent 回复提醒已开启");
                        maybeOfferBackgroundAchievementPopup();
                    } else {
                        AgentReplyMonitorService.stop(this);
                        toast("未获得通知权限；可稍后点击顶部铃铛重新开启。", Toast.LENGTH_LONG);
                    }
                }
        );
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                handleCommittedSystemBack();
            }
        });
        configureWindow();
        root = new FrameLayout(this);
        root.setBackgroundColor(UiKit.BG);
        setContentView(root);
        applySystemInsets();
        markdownDocumentViewer = new MarkdownDocumentViewer(this, () -> {});
        sessionStore = new SecureSessionStore(this);
        recentAgentStore = new RecentAgentStore(this);
        replyMonitorStore = new ReplyMonitorStore(this);
        captureNotificationTarget(getIntent());
        // The UI fixture is deliberately unavailable in the non-debuggable APK.
        // This prevents another app from launching a real installation into a
        // convincing sample dashboard through the exported pairing activity.
        previewMode = (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0
                && getIntent().getBooleanExtra("preview", false);
        if (previewMode) {
            dashboard = PreviewData.dashboard();
            chooseInitialSelection();
            if (!applyPendingNotificationTarget()) showDashboard();
            return;
        }
        try {
            identity = DeviceIdentity.getOrCreate(this);
        } catch (Exception ignored) {
            showFatal("手机安全密钥不可用", "系统无法创建 P-256 设备密钥。请确认屏幕锁与 Android Keystore 可用后重试。");
            return;
        }
        PairingPayload incoming = pairingFromIntent(getIntent());
        if (incoming != null) {
            showPairLogin(incoming);
            return;
        }
        session = sessionStore.load();
        if (session == null) showOnboarding(null);
        else loadDashboard(true);
    }

    private EdgeBackGesturePolicy newEdgeBackGesturePolicy() {
        return new EdgeBackGesturePolicy(
                UiKit.dp(this, 32),
                Math.max(ViewConfiguration.get(this).getScaledTouchSlop(), UiKit.dp(this, 6)),
                UiKit.dp(this, 72),
                350,
                900
        );
    }

    @Override
    public boolean dispatchTouchEvent(MotionEvent event) {
        EdgeBackGesturePolicy gesture = edgeBackGesture;
        if (gesture == null) return super.dispatchTouchEvent(event);
        if (!hasEdgeBackTarget()
                || (screen == Screen.TERMINAL
                && (terminalSelectionActive || multilineTerminalSelectionActive))) {
            gesture.cancel();
            return super.dispatchTouchEvent(event);
        }

        int action = event.getActionMasked();
        boolean triggered = false;
        if (action == MotionEvent.ACTION_DOWN) {
            if (EdgeBackGesturePolicy.isInsideSystemBackGestureRegion(
                    event.getX(),
                    currentSystemGestureLeftInset(root)
            )) {
                // Pixel gesture navigation and Huawei/EMUI/HarmonyOS gesture
                // navigation own this strip. They report the completed swipe
                // through OnBackPressedDispatcher; tracking the raw touch too
                // can apply one physical swipe twice.
                gesture.cancel();
                return super.dispatchTouchEvent(event);
            }
            gesture.onDown(event.getX(), event.getY(), event.getEventTime());
        } else if (action == MotionEvent.ACTION_MOVE) {
            gesture.onMove(event.getX(), event.getY(), event.getEventTime());
        } else if (action == MotionEvent.ACTION_UP) {
            triggered = gesture.onUp(event.getX(), event.getY(), event.getEventTime());
        } else if (action == MotionEvent.ACTION_CANCEL || action == MotionEvent.ACTION_POINTER_DOWN) {
            gesture.cancel();
        }

        if (!triggered) return super.dispatchTouchEvent(event);

        // The child may be a ScrollView, selectable terminal TextView, or
        // EditText. Cancel its pending gesture before replacing the page so a
        // swipe never becomes a click, selection change, or composer edit.
        MotionEvent cancelled = MotionEvent.obtain(event);
        cancelled.setAction(MotionEvent.ACTION_CANCEL);
        super.dispatchTouchEvent(cancelled);
        cancelled.recycle();
        gesture.cancel();
        navigateFromEdgeGesture();
        return true;
    }

    private boolean isAgentIntroductionPage() {
        boolean selectedAgentExists = selectedAgentId != null;
        return EdgeBackGesturePolicy.isAgentIntroductionDashboard(
                screen == Screen.DASHBOARD,
                selectedAgentExists
        );
    }

    private boolean hasEdgeBackTarget() {
        return multilineTerminalOverlay != null
                || MobileBackNavigation.backTarget(currentNavigationSurface())
                != MobileBackNavigation.Destination.NONE
                || hasNavigableParent();
    }

    private void navigateFromEdgeGesture() {
        if (!beginBackCommit()) return;
        navigateUp();
    }

    private MobileBackNavigation.Surface currentNavigationSurface() {
        if (screen == Screen.HISTORY) return MobileBackNavigation.Surface.HISTORY;
        if (screen == Screen.TERMINAL) return MobileBackNavigation.Surface.LIVE_TERMINAL;
        if (isAgentIntroductionPage()) return MobileBackNavigation.Surface.AGENT_INTRODUCTION;
        if (screen == Screen.DASHBOARD && isRecentHome()) return MobileBackNavigation.Surface.RECENT_HOME;
        if (screen == Screen.DASHBOARD) return MobileBackNavigation.Surface.WORKSTATION_SELECTION;
        return MobileBackNavigation.Surface.OTHER;
    }

    private boolean hasNavigableParent() {
        return screen == Screen.TERMINAL
                || screen == Screen.HISTORY
                || screen == Screen.CREATE_AGENT
                || screen == Screen.PAIRING;
    }

    private boolean navigateUp() {
        edgeBackGesture.cancel();
        if (multilineTerminalOverlay != null) {
            closeMultilineTerminalEditor();
            return true;
        }
        MobileBackNavigation.Destination target = MobileBackNavigation.backTarget(currentNavigationSurface());
        if (target == MobileBackNavigation.Destination.AGENT_INTRODUCTION) {
            if (screen == Screen.HISTORY) returnFromHistory();
            else returnToAgentIntroduction(terminalAgent);
            return true;
        }
        if (target == MobileBackNavigation.Destination.RECENT_HOME) {
            showHomeDashboard();
            return true;
        }
        if (target == MobileBackNavigation.Destination.WORKSTATION_DIRECTORY) {
            // Recent Home uses Back as a deliberate directory reveal. A
            // group/Project result returns to the same directory as before.
            showDrawer();
            return true;
        }
        if (screen == Screen.CREATE_AGENT) {
            showDashboard();
            return true;
        }
        if (screen == Screen.PAIRING) {
            showOnboarding(null);
            return true;
        }
        return false;
    }

    private void handleCommittedSystemBack() {
        // Some vendor builds can deliver the system Back callback after the
        // app-level fallback classifier has already completed the same edge
        // swipe. Consume that second delivery instead of navigating twice.
        if (!beginBackCommit()) return;
        if (!navigateUp()) finishAfterTransition();
    }

    private boolean beginBackCommit() {
        return backCommitGuard.tryCommit(SystemClock.uptimeMillis());
    }

    private int currentSystemGestureLeftInset(View owner) {
        WindowInsetsCompat insets = owner == null ? null : ViewCompat.getRootWindowInsets(owner);
        if (insets == null) return systemGestureLeftInsetPx;
        return insets.getInsets(WindowInsetsCompat.Type.systemGestures()).left;
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        captureNotificationTarget(intent);
        if (pendingNotificationAgentId != null) {
            if (!previewMode && session != null) {
                // A reply can be tapped after this Activity has spent hours in
                // the background. Refresh the signed projection before
                // deciding whether the task still owns a usable live terminal.
                loadDashboard(true);
            } else if (dashboard != null && dashboard.agent(pendingNotificationAgentId) != null) {
                if (!applyPendingNotificationTarget()) showDashboard();
            }
            return;
        }
        PairingPayload pairing = pairingFromIntent(intent);
        if (pairing != null) showPairLogin(pairing);
    }

    @Override
    protected void onStart() {
        super.onStart();
        activityVisible = true;
        visibilityGeneration++;
        ReplyAchievementOverlay.attach(this);
        handler.post(this::resumeVisiblePagePolling);
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (awaitingOverlaySettings) {
            awaitingOverlaySettings = false;
            handler.postDelayed(() -> toast(
                    ReplyAchievementOverlay.canDrawOverOtherApps(this)
                            ? "后台左上角成就框已开启"
                            : "未开启悬浮权限；前台仍会显示左上角成就框。",
                    Toast.LENGTH_LONG
            ), 250);
        }
        if (!previewMode && session != null && replyMonitorStore != null) {
            handler.post(() -> startReplyMonitor(false));
        }
    }

    @Override
    protected void onStop() {
        activityVisible = false;
        visibilityGeneration++;
        ReplyAchievementOverlay.detach(this);
        super.onStop();
    }

    @Override
    protected void onDestroy() {
        screenGeneration++;
        handler.removeCallbacksAndMessages(null);
        clearPendingTerminalScrollSync();
        closeMultilineTerminalEditor();
        if (markdownDocumentViewer != null) markdownDocumentViewer.destroy();
        dismissQrScanner();
        cameraIo.shutdownNow();
        io.shutdownNow();
        super.onDestroy();
    }

    private boolean isVisiblePollingCurrent(int scheduledVisibilityGeneration) {
        return VisiblePollingPolicy.isCurrent(
                activityVisible,
                scheduledVisibilityGeneration,
                visibilityGeneration
        );
    }

    private void resumeVisiblePagePolling() {
        if (!activityVisible) return;
        if (screen == Screen.DASHBOARD) {
            if (previewMode) scheduleDashboardRefresh(screenGeneration);
            else refreshDashboard(screenGeneration, true);
        } else if (screen == Screen.TERMINAL && terminalAgent != null && terminalAgent.task != null) {
            pollTerminalFrame(screenGeneration, 0);
        }
    }

    private void configureWindow() {
        Window window = getWindow();
        window.setStatusBarColor(UiKit.BG);
        window.setNavigationBarColor(UiKit.BG);
        window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        if (Build.VERSION.SDK_INT >= 29) {
            window.setStatusBarContrastEnforced(false);
            window.setNavigationBarContrastEnforced(false);
        }
        if (Build.VERSION.SDK_INT >= 30) window.setDecorFitsSystemWindows(false);
    }

    private void applySystemInsets() {
        ViewCompat.setOnApplyWindowInsetsListener(root, (view, insets) -> {
            systemGestureLeftInsetPx = insets.getInsets(WindowInsetsCompat.Type.systemGestures()).left;
            if (Build.VERSION.SDK_INT >= 30) {
                Insets bars = insets.getInsets(
                        WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
                );
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            }
            return insets;
        });
        ViewCompat.requestApplyInsets(root);
    }

    private void replaceContent(View view) {
        clearPendingTerminalScrollSync();
        closeMultilineTerminalEditor();
        root.removeAllViews();
        root.addView(view, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));
    }

    private void showOnboarding(String message) {
        screen = Screen.ONBOARDING;
        screenGeneration++;
        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.setBackgroundColor(UiKit.BG);
        LinearLayout content = UiKit.vertical(this);
        content.setGravity(Gravity.CENTER_HORIZONTAL);
        content.setPadding(UiKit.dp(this, 24), UiKit.dp(this, 44), UiKit.dp(this, 24), UiKit.dp(this, 32));
        scroll.addView(content, new ScrollView.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        TextView mark = UiKit.text(this, "◇", 50, UiKit.ACCENT, Typeface.BOLD);
        mark.setGravity(Gravity.CENTER);
        content.addView(mark, UiKit.margins(-1, 64, 0, 0, 0, 8, this));
        TextView title = UiKit.text(this, "Agent Console", 28, UiKit.TEXT, Typeface.BOLD);
        title.setGravity(Gravity.CENTER);
        content.addView(title, UiKit.margins(-1, -2, 0, 0, 0, 4, this));
        TextView subtitle = UiKit.text(this, "远程查看并控制 Mint 工作站中的 AI CLI", 14, UiKit.MUTED, Typeface.NORMAL);
        subtitle.setGravity(Gravity.CENTER);
        content.addView(subtitle, UiKit.margins(-1, -2, 0, 0, 0, 30, this));

        LinearLayout card = UiKit.vertical(this);
        card.setPadding(UiKit.dp(this, 18), UiKit.dp(this, 20), UiKit.dp(this, 18), UiKit.dp(this, 20));
        card.setBackground(UiKit.background(UiKit.PANEL, 18, UiKit.BORDER, 1, this));
        content.addView(card, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        card.addView(UiKit.text(this, "连接电脑", 20, UiKit.TEXT, Typeface.BOLD));
        TextView explanation = UiKit.text(this,
                "在电脑端打开 设置 → Mobile Remote → 配对手机。扫码只会导入公开 Gateway 配置；密码和设备私钥不会写入二维码。",
                14, UiKit.MUTED, Typeface.NORMAL);
        explanation.setLineSpacing(0, 1.25f);
        card.addView(explanation, UiKit.margins(-1, -2, 0, 10, 0, 18, this));
        if (message != null && !message.isBlank()) {
            TextView notice = UiKit.text(this, message, 13, UiKit.WARNING, Typeface.NORMAL);
            notice.setPadding(UiKit.dp(this, 12), UiKit.dp(this, 10), UiKit.dp(this, 12), UiKit.dp(this, 10));
            notice.setBackground(UiKit.background(Color.rgb(48, 37, 20), 10, UiKit.WARNING, 1, this));
            card.addView(notice, UiKit.margins(-1, -2, 0, 0, 0, 14, this));
        }
        TextView scan = UiKit.action(this, "扫描电脑端二维码", true);
        scan.setOnClickListener(view -> scanPairingCode());
        card.addView(scan, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        TextView or = UiKit.text(this, "或粘贴配对内容", 12, UiKit.MUTED, Typeface.NORMAL);
        or.setGravity(Gravity.CENTER);
        card.addView(or, UiKit.margins(-1, -2, 0, 18, 0, 10, this));
        EditText paste = input("agent-console://pair?…", false);
        paste.setSingleLine(false);
        paste.setMinLines(2);
        paste.setMaxLines(4);
        card.addView(paste, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        TextView continueButton = UiKit.action(this, "读取配对码", false);
        continueButton.setOnClickListener(view -> {
            try {
                showPairLogin(PairingPayload.parse(paste.getText().toString()));
            } catch (IllegalArgumentException error) {
                paste.setError(error.getMessage());
            }
        });
        card.addView(continueButton, UiKit.margins(-1, -2, 0, 10, 0, 0, this));

        TextView security = UiKit.text(this,
                "连接路径：手机 HTTPS → VPS:443 → autossh 反向转发 → Mint 本机 Gateway。无需 Tailscale，不改 Tunnel DNS。",
                12, UiKit.MUTED, Typeface.NORMAL);
        security.setLineSpacing(0, 1.2f);
        content.addView(security, UiKit.margins(-1, -2, 4, 20, 4, 0, this));
        replaceContent(scroll);
    }

    private void scanPairingCode() {
        if (!getPackageManager().hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)) {
            toast("此设备没有可用相机，请粘贴配对内容。");
            return;
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            showQrScanner();
        } else {
            cameraPermissionLauncher.launch(Manifest.permission.CAMERA);
        }
    }

    private void showQrScanner() {
        dismissQrScanner();
        scannerResultDelivered.set(false);
        scannerFrameInFlight.set(false);

        Dialog dialog = new Dialog(this, android.R.style.Theme_Black_NoTitleBar_Fullscreen);
        FrameLayout content = new FrameLayout(this);
        content.setBackgroundColor(Color.BLACK);

        PreviewView preview = new PreviewView(this);
        preview.setImplementationMode(PreviewView.ImplementationMode.COMPATIBLE);
        preview.setScaleType(PreviewView.ScaleType.FILL_CENTER);
        content.addView(preview, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));

        View target = new View(this);
        target.setBackground(UiKit.background(Color.TRANSPARENT, 20, Color.WHITE, 2, this));
        FrameLayout.LayoutParams targetParams = new FrameLayout.LayoutParams(
                UiKit.dp(this, 270),
                UiKit.dp(this, 270),
                Gravity.CENTER
        );
        content.addView(target, targetParams);

        TextView instructions = UiKit.text(this, "将电脑端配对二维码放入方框内\n识别模型已内置，不需要 Google Play 扫码组件", 15, Color.WHITE, Typeface.BOLD);
        instructions.setGravity(Gravity.CENTER);
        instructions.setPadding(UiKit.dp(this, 20), UiKit.dp(this, 18), UiKit.dp(this, 20), UiKit.dp(this, 18));
        instructions.setBackgroundColor(Color.argb(180, 0, 0, 0));
        FrameLayout.LayoutParams instructionParams = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.TOP
        );
        instructionParams.setMargins(0, UiKit.dp(this, 30), 0, 0);
        content.addView(instructions, instructionParams);

        TextView cancel = UiKit.action(this, "取消扫码，改用粘贴", false);
        FrameLayout.LayoutParams cancelParams = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.BOTTOM
        );
        cancelParams.setMargins(UiKit.dp(this, 24), 0, UiKit.dp(this, 24), UiKit.dp(this, 42));
        cancel.setOnClickListener(view -> dismissQrScanner());
        content.addView(cancel, cancelParams);

        dialog.setContentView(content);
        dialog.setOnDismissListener(ignored -> {
            if (scannerDialog == dialog) scannerDialog = null;
            releaseQrScanner();
        });
        scannerDialog = dialog;
        dialog.show();
        Window window = dialog.getWindow();
        if (window != null) {
            window.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
            window.setStatusBarColor(Color.BLACK);
            window.setNavigationBarColor(Color.BLACK);
        }
        startQrCamera(dialog, preview);
    }

    @SuppressLint("MissingPermission")
    private void startQrCamera(Dialog expectedDialog, PreviewView previewView) {
        BarcodeScannerOptions options = new BarcodeScannerOptions.Builder()
                .setBarcodeFormats(Barcode.FORMAT_QR_CODE)
                .build();
        scannerBarcodeClient = BarcodeScanning.getClient(options);
        var providerFuture = ProcessCameraProvider.getInstance(this);
        providerFuture.addListener(() -> {
            if (scannerDialog != expectedDialog || !expectedDialog.isShowing()) return;
            try {
                ProcessCameraProvider provider = providerFuture.get();
                Preview preview = new Preview.Builder().build();
                preview.setSurfaceProvider(previewView.getSurfaceProvider());
                ImageAnalysis analysis = new ImageAnalysis.Builder()
                        .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                        .build();
                analysis.setAnalyzer(cameraIo, this::analyzeQrFrame);
                provider.unbindAll();
                provider.bindToLifecycle(this, CameraSelector.DEFAULT_BACK_CAMERA, preview, analysis);
                scannerCameraProvider = provider;
            } catch (Exception error) {
                Log.e("AgentConsoleMobile", "Bundled QR camera failed", error);
                if (scannerDialog == expectedDialog) {
                    dismissQrScanner();
                    showOnboarding("无法启动相机扫码，请复制电脑端的一次性配对内容并粘贴到这里。");
                }
            }
        }, ContextCompat.getMainExecutor(this));
    }

    private void analyzeQrFrame(ImageProxy imageProxy) {
        if (scannerResultDelivered.get() || !scannerFrameInFlight.compareAndSet(false, true)) {
            imageProxy.close();
            return;
        }
        android.media.Image mediaImage = imageProxy.getImage();
        BarcodeScanner scanner = scannerBarcodeClient;
        if (mediaImage == null || scanner == null) {
            scannerFrameInFlight.set(false);
            imageProxy.close();
            return;
        }
        InputImage image = InputImage.fromMediaImage(
                mediaImage,
                imageProxy.getImageInfo().getRotationDegrees()
        );
        scanner.process(image)
                .addOnSuccessListener(cameraIo, barcodes -> {
                    for (Barcode barcode : barcodes) {
                        String raw = barcode.getRawValue();
                        if (raw == null) continue;
                        try {
                            PairingPayload pairing = PairingPayload.parse(raw);
                            if (scannerResultDelivered.compareAndSet(false, true)) {
                                handler.post(() -> {
                                    dismissQrScanner();
                                    showPairLogin(pairing);
                                });
                            }
                            return;
                        } catch (IllegalArgumentException ignored) {
                            // Ignore unrelated QR codes and keep scanning.
                        }
                    }
                })
                .addOnFailureListener(cameraIo, error -> Log.w("AgentConsoleMobile", "QR frame analysis failed", error))
                .addOnCompleteListener(cameraIo, ignored -> {
                    scannerFrameInFlight.set(false);
                    imageProxy.close();
                });
    }

    private void dismissQrScanner() {
        Dialog dialog = scannerDialog;
        scannerDialog = null;
        if (dialog != null) {
            dialog.setOnDismissListener(null);
            if (dialog.isShowing()) dialog.dismiss();
        }
        releaseQrScanner();
    }

    private void releaseQrScanner() {
        ProcessCameraProvider provider = scannerCameraProvider;
        scannerCameraProvider = null;
        if (provider != null) provider.unbindAll();
        BarcodeScanner scanner = scannerBarcodeClient;
        scannerBarcodeClient = null;
        if (scanner != null) scanner.close();
        scannerFrameInFlight.set(false);
    }

    private void showPairLogin(PairingPayload pairing) {
        screen = Screen.PAIRING;
        int token = ++screenGeneration;
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.setBackgroundColor(UiKit.BG);
        LinearLayout content = UiKit.vertical(this);
        content.setPadding(UiKit.dp(this, 22), UiKit.dp(this, 20), UiKit.dp(this, 22), UiKit.dp(this, 28));
        scroll.addView(content, new ScrollView.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        content.addView(toolbarButton("‹", view -> showOnboarding(null)), UiKit.margins(48, 48, 0, 0, 0, 20, this));
        content.addView(UiKit.text(this, "验证工作站账号", 25, UiKit.TEXT, Typeface.BOLD));
        TextView intro = UiKit.text(this,
                "请使用电脑端 Mobile Remote 中的同一个已验证账号。登录令牌会用 Android Keystore 加密保存。",
                14, UiKit.MUTED, Typeface.NORMAL);
        intro.setLineSpacing(0, 1.25f);
        content.addView(intro, UiKit.margins(-1, -2, 0, 8, 0, 22, this));

        LinearLayout endpoint = UiKit.vertical(this);
        endpoint.setPadding(UiKit.dp(this, 14), UiKit.dp(this, 12), UiKit.dp(this, 14), UiKit.dp(this, 12));
        endpoint.setBackground(UiKit.background(UiKit.PANEL_ALT, 12, UiKit.BORDER, 1, this));
        endpoint.addView(UiKit.text(this, "工作站", 11, UiKit.MUTED, Typeface.BOLD));
        endpoint.addView(UiKit.text(this, pairing.gatewayBaseUrl, 13, UiKit.TEXT, Typeface.NORMAL));
        content.addView(endpoint, UiKit.margins(-1, -2, 0, 0, 0, 22, this));

        TextView emailLabel = UiKit.text(this, "邮箱", 13, UiKit.MUTED, Typeface.BOLD);
        content.addView(emailLabel, UiKit.margins(-1, -2, 2, 0, 0, 7, this));
        EditText email = input("owner@example.com", false);
        email.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS);
        email.setSingleLine(true);
        content.addView(email, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        TextView passwordLabel = UiKit.text(this, "密码", 13, UiKit.MUTED, Typeface.BOLD);
        content.addView(passwordLabel, UiKit.margins(-1, -2, 2, 16, 0, 7, this));
        EditText password = input("至少 8 个字符", true);
        password.setSingleLine(true);
        content.addView(password, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        TextView submit = UiKit.action(this, "登录并申请配对", true);
        content.addView(submit, UiKit.margins(-1, -2, 0, 22, 0, 0, this));
        TextView progress = UiKit.text(this, "", 13, UiKit.MUTED, Typeface.NORMAL);
        progress.setGravity(Gravity.CENTER);
        content.addView(progress, UiKit.margins(-1, -2, 0, 12, 0, 0, this));
        submit.setOnClickListener(view -> {
            String emailValue = email.getText().toString().trim();
            String passwordValue = password.getText().toString();
            if (!emailValue.contains("@")) {
                email.setError("请输入有效邮箱。");
                return;
            }
            if (passwordValue.length() < 8) {
                password.setError("密码至少需要 8 个字符。");
                return;
            }
            setBusy(submit, true, "正在验证…");
            progress.setText("正在连接 Supabase 并签署设备配对请求…");
            submitIo(() -> {
                SessionConfig signedIn = client.signIn(pairing, emailValue, passwordValue, identity);
                AgentConsoleClient.PairingState state = client.claim(
                        pairing,
                        signedIn,
                        identity,
                        Build.MANUFACTURER + " " + Build.MODEL
                );
                return new Object[] { signedIn, state };
            }, result -> {
                if (screen != Screen.PAIRING || token != screenGeneration) return;
                session = (SessionConfig) result[0];
                showPairingConfirmation(pairing, (AgentConsoleClient.PairingState) result[1]);
            }, error -> {
                if (screen != Screen.PAIRING || token != screenGeneration) return;
                Log.e("AgentConsoleMobile", "Pairing login/claim failed", error);
                setBusy(submit, false, "登录并申请配对");
                progress.setText(friendlyError(error));
                progress.setTextColor(UiKit.DANGER);
            });
        });
        replaceContent(scroll);
    }

    private void showPairingConfirmation(PairingPayload pairing, AgentConsoleClient.PairingState initial) {
        screen = Screen.PAIRING;
        int token = ++screenGeneration;
        LinearLayout content = UiKit.vertical(this);
        content.setGravity(Gravity.CENTER_HORIZONTAL);
        content.setPadding(UiKit.dp(this, 26), UiKit.dp(this, 34), UiKit.dp(this, 26), UiKit.dp(this, 28));
        content.setBackgroundColor(UiKit.BG);
        TextView icon = UiKit.text(this, "✓", 36, UiKit.SUCCESS, Typeface.BOLD);
        icon.setGravity(Gravity.CENTER);
        icon.setBackground(UiKit.background(Color.rgb(20, 48, 39), 40, UiKit.SUCCESS, 1, this));
        content.addView(icon, UiKit.margins(72, 72, 0, 16, 0, 22, this));
        TextView title = UiKit.text(this, "在电脑端确认", 25, UiKit.TEXT, Typeface.BOLD);
        title.setGravity(Gravity.CENTER);
        content.addView(title);
        TextView help = UiKit.text(this, "请核对电脑与手机显示的 6 位数字完全一致，然后在电脑端点击确认。", 14, UiKit.MUTED, Typeface.NORMAL);
        help.setGravity(Gravity.CENTER);
        help.setLineSpacing(0, 1.25f);
        content.addView(help, UiKit.margins(-1, -2, 0, 10, 0, 26, this));
        TextView sas = UiKit.text(this, formatSas(initial.sas), 42, UiKit.TEXT, Typeface.BOLD);
        sas.setGravity(Gravity.CENTER);
        sas.setLetterSpacing(0.12f);
        sas.setPadding(UiKit.dp(this, 18), UiKit.dp(this, 18), UiKit.dp(this, 18), UiKit.dp(this, 18));
        sas.setBackground(UiKit.background(UiKit.PANEL, 16, UiKit.ACCENT, 1, this));
        content.addView(sas, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        ProgressBar spinner = new ProgressBar(this);
        content.addView(spinner, UiKit.margins(42, 42, 0, 28, 0, 12, this));
        TextView stateText = UiKit.text(this, "等待电脑端确认…", 13, UiKit.MUTED, Typeface.NORMAL);
        stateText.setGravity(Gravity.CENTER);
        content.addView(stateText);
        Space flexible = new Space(this);
        content.addView(flexible, new LinearLayout.LayoutParams(1, 0, 1));
        TextView cancel = UiKit.action(this, "取消并重新扫码", false);
        cancel.setOnClickListener(view -> showOnboarding(null));
        content.addView(cancel, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        replaceContent(content);
        pollPairing(pairing, token, stateText, 0);
    }

    private void pollPairing(PairingPayload pairing, int token, TextView stateText, int attempt) {
        if (screen != Screen.PAIRING || token != screenGeneration) return;
        if (attempt > 160) {
            stateText.setText("配对码已超时，请重新扫码。");
            stateText.setTextColor(UiKit.DANGER);
            return;
        }
        handler.postDelayed(() -> submitIo(
                () -> client.pairingStatus(pairing, session, identity),
                state -> {
                    if (screen != Screen.PAIRING || token != screenGeneration) return;
                    if ("paired".equals(state.status)) {
                        try {
                            sessionStore.save(session);
                        } catch (Exception ignored) {
                            stateText.setText("无法安全保存会话，请检查 Android Keystore。");
                            stateText.setTextColor(UiKit.DANGER);
                            return;
                        }
                        toast("手机配对成功");
                        loadDashboard(true);
                    } else {
                        if ("activating".equals(state.status)) {
                            stateText.setText("电脑已确认，正在同步设备授权…");
                            stateText.setTextColor(UiKit.ACCENT);
                        }
                        pollPairing(pairing, token, stateText, attempt + 1);
                    }
                },
                error -> {
                    if (screen != Screen.PAIRING || token != screenGeneration) return;
                    if (error instanceof AgentConsoleClient.ApiException
                            && ((AgentConsoleClient.ApiException) error).status == 403) {
                        stateText.setText("配对码已失效，请在电脑端重新生成。");
                        stateText.setTextColor(UiKit.DANGER);
                    } else {
                        stateText.setText("网络不稳定，正在重试…");
                        pollPairing(pairing, token, stateText, attempt + 1);
                    }
                }
        ), 1800);
    }

    private void loadDashboard(boolean showLoading) {
        screen = Screen.LOADING;
        int token = ++screenGeneration;
        if (showLoading) replaceContent(loadingView("正在读取远程工作站…"));
        submitIo(() -> {
            ensureFreshSession();
            return client.dashboard(session, identity);
        }, value -> {
            if (token != screenGeneration) return;
            dashboardRefreshFailures = 0;
            dashboard = value;
            chooseInitialSelection();
            if (!applyPendingNotificationTarget()) showDashboard();
            startReplyMonitor(true);
        }, error -> {
            if (token != screenGeneration) return;
            if (error instanceof AgentConsoleClient.ApiException
                    && ("SESSION_EXPIRED".equals(((AgentConsoleClient.ApiException) error).code)
                    || ((AgentConsoleClient.ApiException) error).status == 401)) {
                clearStoredMobileSession();
                session = null;
                showOnboarding("登录已过期，请重新配对。");
            } else {
                showConnectionError(error);
            }
        });
    }

    private void chooseInitialSelection() {
        if (dashboard == null) return;
        if (selectedAgentId != null) {
            if (dashboard.agent(selectedAgentId) != null) return;
            selectedAgentId = null;
            showAllAgents = false;
        }
        if (selectedProjectId != null) {
            if (dashboard.project(selectedProjectId) != null) return;
            selectedProjectId = null;
            showAllAgents = false;
        }
        if (selectedGroupId != null) {
            if (dashboard.group(selectedGroupId) != null) return;
            selectedGroupId = null;
            showAllAgents = false;
        }
        selectedGroupId = null;
        selectedAgentId = null;
        selectedProjectId = null;
    }

    private void showDashboard() {
        if (dashboard == null) {
            loadDashboard(true);
            return;
        }
        screen = Screen.DASHBOARD;
        int token = ++screenGeneration;
        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        LinearLayout page = UiKit.vertical(this);
        page.setBackgroundColor(UiKit.BG);
        page.addView(dashboardToolbar(), new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, UiKit.dp(this, 58)));
        dashboardScroll = new ScrollView(this);
        dashboardScroll.setFillViewport(true);
        dashboardBody = UiKit.vertical(this);
        dashboardBody.setPadding(UiKit.dp(this, 16), UiKit.dp(this, 16), UiKit.dp(this, 16), UiKit.dp(this, 28));
        dashboardScroll.addView(dashboardBody, new ScrollView.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        page.addView(dashboardScroll, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
        renderDashboardBody();
        replaceContent(page);
        scheduleDashboardRefresh(token);
    }

    private View dashboardToolbar() {
        LinearLayout toolbar = UiKit.horizontal(this);
        toolbar.setPadding(UiKit.dp(this, 8), 0, UiKit.dp(this, 8), 0);
        toolbar.setBackgroundColor(Color.rgb(11, 17, 26));
        TextView directory = toolbarButton("☰", view -> showDrawer());
        directory.setContentDescription("打开工作站目录");
        directory.setTextSize(20);
        directory.setBackground(UiKit.background(UiKit.PANEL_ALT, 24, UiKit.BORDER, 1, this));
        toolbar.addView(directory, UiKit.margins(44, 44, 0, 0, 6, 0, this));
        LinearLayout titleBox = UiKit.vertical(this);
        TextView title = UiKit.text(this, "Agent Console", 17, UiKit.TEXT, Typeface.BOLD);
        dashboardConnectionView = UiKit.text(this, previewMode ? "● 预览数据" : "● 远程已连接", 11, UiKit.SUCCESS, Typeface.NORMAL);
        titleBox.addView(title);
        titleBox.addView(dashboardConnectionView, UiKit.margins(-1, -2, 0, 3, 0, 0, this));
        updateDashboardConnectionIndicator();
        toolbar.addView(titleBox, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        TextView reminder = toolbarButton(replyReminderReady() ? "🔔" : "🔕", view -> showReplyReminderSettings());
        reminder.setTextSize(17);
        reminder.setTextColor(replyReminderReady() ? UiKit.ACCENT : UiKit.MUTED);
        reminder.setContentDescription(replyReminderReady() ? "Agent 回复提醒已开启" : "设置 Agent 回复提醒");
        toolbar.addView(reminder, new LinearLayout.LayoutParams(UiKit.dp(this, 44), UiKit.dp(this, 48)));
        TextView add = toolbarButton("＋ 新建", view -> showCreateAgent());
        add.setTextSize(13);
        add.setTypeface(Typeface.create("sans", Typeface.BOLD));
        add.setTextColor(UiKit.ACCENT);
        add.setContentDescription("在 tmux 中新建 Agent");
        toolbar.addView(add, new LinearLayout.LayoutParams(UiKit.dp(this, 78), UiKit.dp(this, 48)));
        toolbar.addView(toolbarButton("↻", view -> refreshDashboardNow()), new LinearLayout.LayoutParams(UiKit.dp(this, 48), UiKit.dp(this, 48)));
        return toolbar;
    }

    private void showCreateAgent() {
        if (dashboard == null) return;
        if (previewMode) {
            toast("预览模式不会在电脑上启动真实 CLI。");
            return;
        }
        List<Models.Project> projectOptions = new ArrayList<>(dashboard.projects);
        projectOptions.sort((left, right) -> {
            Models.ProjectGroup leftGroup = dashboard.group(left.groupId);
            Models.ProjectGroup rightGroup = dashboard.group(right.groupId);
            int groupOrder = Integer.compare(leftGroup == null ? 0 : leftGroup.order, rightGroup == null ? 0 : rightGroup.order);
            return groupOrder != 0 ? groupOrder : Integer.compare(left.order, right.order);
        });
        if (projectOptions.isEmpty()) {
            toast("手机当前没有可见 Project，暂时无法新建 Agent。", Toast.LENGTH_LONG);
            return;
        }

        screen = Screen.CREATE_AGENT;
        int token = ++screenGeneration;
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.setBackgroundColor(UiKit.BG);
        LinearLayout content = UiKit.vertical(this);
        content.setPadding(UiKit.dp(this, 18), UiKit.dp(this, 12), UiKit.dp(this, 18), UiKit.dp(this, 30));
        scroll.addView(content, new ScrollView.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        LinearLayout toolbar = UiKit.horizontal(this);
        toolbar.addView(toolbarButton("‹", view -> showDashboard()), new LinearLayout.LayoutParams(UiKit.dp(this, 48), UiKit.dp(this, 48)));
        LinearLayout heading = UiKit.vertical(this);
        heading.addView(UiKit.text(this, "新建 Agent", 19, UiKit.TEXT, Typeface.BOLD));
        heading.addView(UiKit.text(this, "自动创建独立 tmux 并启动 AI CLI", 11, UiKit.MUTED, Typeface.NORMAL));
        toolbar.addView(heading, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        content.addView(toolbar);

        LinearLayout form = UiKit.vertical(this);
        form.setPadding(UiKit.dp(this, 15), UiKit.dp(this, 15), UiKit.dp(this, 15), UiKit.dp(this, 17));
        form.setBackground(UiKit.background(UiKit.PANEL, 16, UiKit.BORDER, 1, this));
        content.addView(form, UiKit.margins(-1, -2, 0, 12, 0, 0, this));

        EditText name = input("例如：发布检查", false);
        name.setSingleLine(true);
        addCreateField(form, "名称", name, 0);

        int initialProjectIndex = 0;
        for (int index = 0; index < projectOptions.size(); index++) {
            if (projectOptions.get(index).id.equals(selectedProjectId)) initialProjectIndex = index;
        }
        int[] projectIndex = { initialProjectIndex };
        String[] projectLabels = new String[projectOptions.size()];
        for (int index = 0; index < projectOptions.size(); index++) {
            Models.Project project = projectOptions.get(index);
            Models.ProjectGroup group = dashboard.group(project.groupId);
            projectLabels[index] = (group == null ? "未分组" : group.name) + " / " + project.name;
        }
        TextView projectChoice = createChoice(projectLabels[projectIndex[0]]);
        projectChoice.setOnClickListener(view -> new AlertDialog.Builder(this)
                .setTitle("选择 Project")
                .setSingleChoiceItems(projectLabels, projectIndex[0], (dialog, which) -> {
                    projectIndex[0] = which;
                    projectChoice.setText(projectLabels[which] + "  ▾");
                    dialog.dismiss();
                })
                .setNegativeButton("取消", null)
                .show());
        addCreateField(form, "所属 Project", projectChoice, 14);

        String[] cliLabels = { "OpenAI · Codex CLI", "Anthropic · Claude Code", "Google · Gemini CLI", "Google · Antigravity CLI" };
        String[] cliValues = { "codex", "claude", "gemini", "antigravity" };
        int[] cliIndex = { 0 };
        TextView cliChoice = createChoice(cliLabels[0]);
        cliChoice.setOnClickListener(view -> new AlertDialog.Builder(this)
                .setTitle("选择 AI CLI")
                .setSingleChoiceItems(cliLabels, cliIndex[0], (dialog, which) -> {
                    cliIndex[0] = which;
                    cliChoice.setText(cliLabels[which] + "  ▾");
                    dialog.dismiss();
                })
                .setNegativeButton("取消", null)
                .show());
        addCreateField(form, "AI CLI 厂商", cliChoice, 14);
        TextView fixedHint = UiKit.text(this, "只允许启动所选的固定 CLI，不接受任意 shell 命令。", 11, UiKit.MUTED, Typeface.NORMAL);
        form.addView(fixedHint, UiKit.margins(-1, -2, 2, 5, 0, 0, this));

        EditText recoverySessionId = input("留空则创建新会话", false);
        recoverySessionId.setSingleLine(true);
        addCreateField(form, "恢复会话 UUID（可选）", recoverySessionId, 14);
        TextView recoveryHint = UiKit.text(
                this,
                "支持 Codex UUID、Claude session ID 或 Antigravity conversation ID。Core 会先核对本地历史，再在 tmux 中恢复。",
                11,
                UiKit.MUTED,
                Typeface.NORMAL
        );
        form.addView(recoveryHint, UiKit.margins(-1, -2, 2, 5, 0, 0, this));

        EditText cwd = input("留空使用 Mint 用户主目录", false);
        cwd.setSingleLine(true);
        addCreateField(form, "运行文件夹", cwd, 14);

        CheckBox customTmux = createCheckBox("手动输入 tmux 名称", false);
        form.addView(customTmux, UiKit.margins(-1, -2, 0, 14, 0, 0, this));
        EditText tmux = input("例如：release-review", false);
        tmux.setSingleLine(true);
        tmux.setVisibility(View.GONE);
        form.addView(tmux, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        customTmux.setOnCheckedChangeListener((button, checked) -> tmux.setVisibility(checked ? View.VISIBLE : View.GONE));
        TextView tmuxHint = UiKit.text(this, "留空时由 Core 自动分配不重复的 tmux 名称。", 11, UiKit.MUTED, Typeface.NORMAL);
        form.addView(tmuxHint, UiKit.margins(-1, -2, 2, 6, 0, 0, this));

        EditText goal = input("可选", false);
        goal.setMinLines(2);
        goal.setGravity(Gravity.TOP | Gravity.START);
        goal.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE);
        addCreateField(form, "目标", goal, 14);
        EditText note = input("可选", false);
        note.setMinLines(2);
        note.setGravity(Gravity.TOP | Gravity.START);
        note.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE);
        addCreateField(form, "备注", note, 14);

        CheckBox autoStart = createCheckBox("包含在工作区恢复中", true);
        form.addView(autoStart, UiKit.margins(-1, -2, 0, 14, 0, 0, this));
        TextView submit = UiKit.action(this, "创建并启动", true);
        content.addView(submit, UiKit.margins(-1, -2, 0, 14, 0, 0, this));
        TextView state = UiKit.text(this, "", 12, UiKit.MUTED, Typeface.NORMAL);
        state.setGravity(Gravity.CENTER);
        content.addView(state, UiKit.margins(-1, -2, 0, 8, 0, 0, this));

        submit.setOnClickListener(view -> {
            String agentName = name.getText().toString().trim();
            if (agentName.isEmpty()) {
                name.setError("请输入 Agent 名称。");
                return;
            }
            String tmuxName = customTmux.isChecked() ? tmux.getText().toString().trim() : "";
            if (customTmux.isChecked() && !tmuxName.matches("^[a-zA-Z0-9_.-]{1,80}$")) {
                tmux.setError("只能使用字母、数字、点、短横线和下划线。");
                return;
            }
            String cliValue = cliValues[cliIndex[0]];
            String cwdValue = cwd.getText().toString();
            String goalValue = goal.getText().toString();
            String noteValue = note.getText().toString();
            String recoverySessionIdValue = recoverySessionId.getText().toString().trim();
            if (!recoverySessionIdValue.isEmpty() && !recoverySessionIdValue.matches("(?i)^[a-f0-9-]{16,64}$")) {
                recoverySessionId.setError("请输入有效的会话 UUID。");
                return;
            }
            if (!recoverySessionIdValue.isEmpty() && "gemini".equals(cliValue)) {
                recoverySessionId.setError("Gemini CLI 与 Antigravity 不共用会话 UUID。");
                return;
            }
            boolean autoStartValue = autoStart.isChecked();
            setBusy(submit, true, "正在创建…");
            state.setText("正在由 Mint Core 验证目录、分配 tmux 并启动 CLI…");
            Models.Project project = projectOptions.get(projectIndex[0]);
            submitIo(() -> {
                ensureFreshSession();
                Models.AgentCreation created = client.createAgent(
                        session,
                        identity,
                        project.id,
                        agentName,
                        cliValue,
                        tmuxName,
                        cwdValue,
                        goalValue,
                        noteValue,
                        recoverySessionIdValue,
                        autoStartValue
                );
                Models.Dashboard refreshed = null;
                try {
                    refreshed = client.dashboard(session, identity);
                } catch (Exception refreshError) {
                    Log.w("AgentConsoleMobile", "Agent was created but the immediate dashboard refresh failed", refreshError);
                }
                return new Object[] { created, refreshed };
            }, result -> {
                if (screen != Screen.CREATE_AGENT || token != screenGeneration) return;
                Models.AgentCreation created = (Models.AgentCreation) result[0];
                Models.Dashboard refreshed = (Models.Dashboard) result[1];
                if (refreshed != null) {
                    dashboard = refreshed;
                    selectAgent(created.agentId, true);
                    chooseInitialSelection();
                }
                showDashboard();
                toast(!created.mobileAccessGranted
                        ? "Agent 已创建，但手机遥控权限未能保存，请在电脑端检查。"
                        : created.started
                            ? "已创建并启动：tmux " + created.tmuxSession
                            : "Agent 已保存，但 CLI 未启动：" + empty(created.message, created.action),
                        Toast.LENGTH_LONG);
            }, error -> {
                if (screen != Screen.CREATE_AGENT || token != screenGeneration) return;
                setBusy(submit, false, "创建并启动");
                state.setText("创建失败：" + friendlyError(error));
                state.setTextColor(UiKit.DANGER);
            });
        });
        replaceContent(scroll);
    }

    private void addCreateField(LinearLayout parent, String label, View field, int topMarginDp) {
        TextView caption = UiKit.text(this, label, 12, UiKit.MUTED, Typeface.BOLD);
        parent.addView(caption, UiKit.margins(-1, -2, 2, topMarginDp, 0, 7, this));
        parent.addView(field, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
    }

    private TextView createChoice(String value) {
        TextView choice = UiKit.text(this, value + "  ▾", 14, UiKit.TEXT, Typeface.NORMAL);
        choice.setGravity(Gravity.CENTER_VERTICAL);
        choice.setPadding(UiKit.dp(this, 13), UiKit.dp(this, 12), UiKit.dp(this, 13), UiKit.dp(this, 12));
        choice.setBackground(UiKit.background(UiKit.PANEL_ALT, 11, UiKit.BORDER, 1, this));
        choice.setClickable(true);
        choice.setFocusable(true);
        return choice;
    }

    private CheckBox createCheckBox(String label, boolean checked) {
        CheckBox checkBox = new CheckBox(this);
        checkBox.setText(label);
        checkBox.setTextSize(13);
        checkBox.setTextColor(UiKit.TEXT);
        checkBox.setChecked(checked);
        checkBox.setButtonTintList(android.content.res.ColorStateList.valueOf(UiKit.ACCENT));
        return checkBox;
    }

    private void renderDashboardBody() {
        if (dashboardBody == null || dashboard == null) return;
        int scrollY = dashboardScroll == null ? 0 : dashboardScroll.getScrollY();
        dashboardBody.removeAllViews();
        List<Models.Agent> agents = selectedAgents();
        boolean compactRecentHome = isRecentHome();
        String heading = selectionHeading();
        dashboardBody.addView(UiKit.text(this, heading, 22, UiKit.TEXT, Typeface.BOLD));
        TextView count = UiKit.text(this,
                agents.size() + " 个 Agent · 更新于 " + formatTime(dashboard.capturedAt),
                12, UiKit.MUTED, Typeface.NORMAL);
        dashboardBody.addView(count, UiKit.margins(-1, -2, 0, 5, 0, 16, this));
        if (agents.isEmpty()) {
            LinearLayout empty = UiKit.vertical(this);
            empty.setGravity(Gravity.CENTER);
            empty.setPadding(0, UiKit.dp(this, 64), 0, UiKit.dp(this, 64));
            empty.setBackground(UiKit.background(UiKit.PANEL, 16, UiKit.BORDER, 1, this));
            TextView icon = UiKit.text(this, "◇", 32, UiKit.MUTED, Typeface.NORMAL);
            icon.setGravity(Gravity.CENTER);
            empty.addView(icon);
            TextView text = UiKit.text(this, "这个节点下没有已授权的 Agent", 14, UiKit.MUTED, Typeface.NORMAL);
            text.setGravity(Gravity.CENTER);
            empty.addView(text, UiKit.margins(-1, -2, 0, 12, 0, 0, this));
            dashboardBody.addView(empty, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        } else if (compactRecentHome) {
            dashboardBody.addView(compactHomeAgentGrid(agents));
        } else {
            for (Models.Agent agent : agents) {
                dashboardBody.addView(
                        agentCard(agent),
                        UiKit.margins(-1, -2, 0, 0, 0, 14, this)
                );
            }
        }
        if (dashboardScroll != null) dashboardScroll.post(() -> dashboardScroll.scrollTo(0, scrollY));
    }

    private boolean isRecentHome() {
        return selectedGroupId == null
                && selectedProjectId == null
                && selectedAgentId == null
                && !showAllAgents;
    }

    private List<Models.Agent> selectedAgents() {
        if (dashboard == null) return List.of();
        if (selectedAgentId != null) {
            Models.Agent agent = dashboard.agent(selectedAgentId);
            return agent == null ? List.of() : List.of(agent);
        }
        if (selectedProjectId != null) return dashboard.agentsIn(selectedProjectId);
        List<Models.Agent> result = new ArrayList<>();
        if (selectedGroupId != null) {
            for (Models.Project project : dashboard.projectsIn(selectedGroupId)) result.addAll(dashboard.agentsIn(project.id));
        } else if (showAllAgents) {
            result.addAll(dashboard.agents);
            result.sort(Comparator.comparing(agent -> agent.name));
        } else {
            return RecentAgentPolicy.select(
                    dashboard.agents,
                    recentAgentStore.load(recentWorkstationId()),
                    RecentAgentPolicy.COMPACT_HOME_LIMIT
            );
        }
        return result;
    }

    private String selectionHeading() {
        if (selectedAgentId != null && dashboard.agent(selectedAgentId) != null) return dashboard.agent(selectedAgentId).name;
        if (selectedProjectId != null && dashboard.project(selectedProjectId) != null) return dashboard.project(selectedProjectId).name;
        if (selectedGroupId != null && dashboard.group(selectedGroupId) != null) return dashboard.group(selectedGroupId).name;
        return showAllAgents ? "全部 Agent" : "最近常用";
    }

    private String recentWorkstationId() {
        if (previewMode) return "preview-workstation";
        return session == null ? "" : session.workstationId;
    }

    private void rememberAgentUse(String agentId) {
        recentAgentStore.markUsed(recentWorkstationId(), agentId);
    }

    private void selectAgent(String agentId, boolean remember) {
        selectedGroupId = null;
        selectedProjectId = null;
        selectedAgentId = agentId;
        showAllAgents = false;
        if (remember) rememberAgentUse(agentId);
    }

    private void showHomeDashboard() {
        selectedGroupId = null;
        selectedProjectId = null;
        selectedAgentId = null;
        showAllAgents = false;
        if (dashboardScroll != null) dashboardScroll.scrollTo(0, 0);
        renderDashboardBody();
    }

    private View compactHomeAgentCard(Models.Agent agent) {
        Models.Project project = dashboard.project(agent.projectId);
        int projectColor = UiKit.safeColor(project == null ? agent.color : project.color, UiKit.ACCENT);
        LinearLayout card = UiKit.vertical(this);
        card.setGravity(Gravity.START);
        card.setMinimumHeight(UiKit.dp(this, 98));
        card.setPadding(UiKit.dp(this, 10), UiKit.dp(this, 9), UiKit.dp(this, 10), UiKit.dp(this, 9));
        card.setBackground(UiKit.background(UiKit.PANEL, 14, projectColor, 1, this));
        card.setClickable(true);
        card.setFocusable(true);
        card.setForeground(getDrawable(android.R.drawable.list_selector_background));

        LinearLayout heading = UiKit.horizontal(this);
        heading.setGravity(Gravity.CENTER_VERTICAL);
        heading.addView(providerBadge(agent.kind, agent.cli), UiKit.margins(34, 34, 0, 0, 8, 0, this));
        TextView name = UiKit.text(this, agent.name, 14, UiKit.TEXT, Typeface.BOLD);
        name.setMaxLines(2);
        name.setEllipsize(android.text.TextUtils.TruncateAt.END);
        heading.addView(name, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        card.addView(heading, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        TextView tmux = UiKit.text(this, "tmux · " + empty(agent.tmuxSession, "未配置"), 11, UiKit.MUTED, Typeface.NORMAL);
        tmux.setSingleLine(true);
        tmux.setEllipsize(android.text.TextUtils.TruncateAt.END);
        card.addView(tmux, UiKit.margins(-1, -2, 0, 7, 0, 0, this));

        int statusColor = agentStatusColor(agent.status);
        TextView status = UiKit.text(this, agentStatusLabel(agent.status), 9, statusColor, Typeface.BOLD);
        status.setSingleLine(true);
        status.setGravity(Gravity.CENTER);
        status.setPadding(UiKit.dp(this, 7), UiKit.dp(this, 3), UiKit.dp(this, 7), UiKit.dp(this, 3));
        status.setBackground(UiKit.background(Color.rgb(12, 20, 30), 12, statusColor, 1, this));
        card.addView(status, UiKit.margins(-2, -2, 0, 7, 0, 0, this));

        card.setContentDescription(
                providerDisplayName(agent.cli) + " Agent，" + agent.name
                        + "，tmux " + empty(agent.tmuxSession, "未配置")
                        + "，" + agentStatusLabel(agent.status).replace("● ", "")
        );
        card.setOnClickListener(view -> {
            selectAgent(agent.id, true);
            if (dashboardScroll != null) dashboardScroll.scrollTo(0, 0);
            renderDashboardBody();
        });
        return card;
    }

    private View compactHomeAgentGrid(List<Models.Agent> agents) {
        LinearLayout grid = UiKit.vertical(this);
        int columns = RecentAgentPolicy.COMPACT_HOME_COLUMNS;
        for (int index = 0; index < agents.size(); index += columns) {
            LinearLayout row = UiKit.horizontal(this);
            row.setGravity(Gravity.TOP);
            for (int column = 0; column < columns; column++) {
                int agentIndex = index + column;
                LinearLayout.LayoutParams cell = new LinearLayout.LayoutParams(
                        0,
                        ViewGroup.LayoutParams.WRAP_CONTENT,
                        1
                );
                if (column == 0) cell.setMargins(0, 0, UiKit.dp(this, 4), 0);
                else cell.setMargins(UiKit.dp(this, 4), 0, 0, 0);
                if (agentIndex < agents.size()) row.addView(compactHomeAgentCard(agents.get(agentIndex)), cell);
                else row.addView(new View(this), cell);
            }
            grid.addView(row, UiKit.margins(-1, -2, 0, 0, 0, 8, this));
        }
        return grid;
    }

    private View agentCard(Models.Agent agent) {
        Models.Project project = dashboard.project(agent.projectId);
        int projectColor = UiKit.safeColor(project == null ? agent.color : project.color, UiKit.ACCENT);
        LinearLayout card = UiKit.vertical(this);
        card.setPadding(UiKit.dp(this, 16), UiKit.dp(this, 16), UiKit.dp(this, 16), UiKit.dp(this, 16));
        card.setBackground(UiKit.background(UiKit.PANEL, 18, projectColor, 1, this));

        LinearLayout top = UiKit.horizontal(this);
        top.addView(providerBadge(agent.kind, agent.cli), UiKit.margins(46, 46, 0, 0, 12, 0, this));
        LinearLayout names = UiKit.vertical(this);
        TextView projectName = UiKit.text(this, project == null ? "未分组项目" : project.name, 11, UiKit.MUTED, Typeface.BOLD);
        TextView agentName = UiKit.text(this, agent.name, 18, UiKit.TEXT, Typeface.BOLD);
        agentName.setMaxLines(2);
        names.addView(projectName);
        names.addView(agentName, UiKit.margins(-1, -2, 0, 3, 0, 0, this));
        top.addView(names, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        card.addView(top);
        if (!agent.goal.isBlank()) {
            TextView goal = UiKit.text(this, "目标 · " + agent.goal, 13, projectColor, Typeface.BOLD);
            goal.setLineSpacing(0, 1.15f);
            card.addView(goal, UiKit.margins(-1, -2, 58, 9, 0, 0, this));
        }

        LinearLayout meta = UiKit.vertical(this);
        meta.setPadding(UiKit.dp(this, 12), UiKit.dp(this, 10), UiKit.dp(this, 12), UiKit.dp(this, 10));
        meta.setBackground(UiKit.background(UiKit.PANEL_ALT, 10, UiKit.BORDER, 0, this));
        meta.addView(UiKit.text(this, "创建时间  " + (agent.createdAt == null ? "未知" : formatTime(agent.createdAt)), 12, UiKit.MUTED, Typeface.NORMAL));
        TextView displayName = UiKit.text(this, "显示名称  " + empty(agent.displayName, agent.name), 12, UiKit.MUTED, Typeface.NORMAL);
        displayName.setMaxLines(2);
        meta.addView(displayName, UiKit.margins(-1, -2, 0, 7, 0, 0, this));
        meta.addView(UiKit.text(this, "PID  " + (agent.pid == null ? "未识别" : agent.pid), 12, UiKit.MUTED, Typeface.NORMAL), UiKit.margins(-1, -2, 0, 7, 0, 0, this));
        TextView tmuxName = UiKit.text(this, "tmux 名称  " + empty(agent.tmuxSession, "未配置"), 12, UiKit.MUTED, Typeface.NORMAL);
        tmuxName.setTextIsSelectable(!agent.tmuxSession.isBlank());
        tmuxName.setMaxLines(2);
        meta.addView(tmuxName, UiKit.margins(-1, -2, 0, 7, 0, 0, this));
        TextView cwd = UiKit.text(this, "运行文件夹  " + empty(agent.workingDirectory, "未提供"), 12, UiKit.MUTED, Typeface.NORMAL);
        cwd.setMaxLines(3);
        meta.addView(cwd, UiKit.margins(-1, -2, 0, 7, 0, 0, this));
        if ("codex".equals(agent.kind) || "claude".equals(agent.kind) || "antigravity".equals(agent.kind)) {
            TextView sessionId = UiKit.text(this, sessionIdLabel(agent.cli) + "  " + empty(agent.sessionId, "未识别"), 11, UiKit.MUTED, Typeface.NORMAL);
            sessionId.setLineSpacing(0, 1.12f);
            sessionId.setTextIsSelectable(!agent.sessionId.isBlank());
            sessionId.setMaxLines(4);
            meta.addView(sessionId, UiKit.margins(-1, -2, 0, 7, 0, 0, this));
        }
        card.addView(meta, UiKit.margins(-1, -2, 0, 14, 0, 12, this));

        card.addView(snippet("第一条命令", agent.firstPrompt));
        card.addView(snippet("最近一条命令", agent.latestPrompt), UiKit.margins(-1, -2, 0, 8, 0, 0, this));
        card.addView(snippet("最近完成回复（末尾）", agent.lastCompletedResponse), UiKit.margins(-1, -2, 0, 8, 0, 0, this));

        TextView note = UiKit.text(this, "备注 · " + empty(agent.note, "无"), 12, agent.note.isBlank() ? UiKit.MUTED : UiKit.TEXT, Typeface.NORMAL);
        note.setLineSpacing(0, 1.15f);
        card.addView(note, UiKit.margins(-1, -2, 2, 14, 2, 10, this));

        LinearLayout stateRow = UiKit.horizontal(this);
        TextView status = statusChip(agent.status);
        stateRow.addView(status);
        TextView task = UiKit.text(this,
                agent.task == null ? "无活动任务" : directTerminal(agent) ? "已验证直接终端" : taskAdapter(agent.task.adapter),
                11, UiKit.MUTED, Typeface.NORMAL);
        stateRow.addView(task, UiKit.margins(-2, -2, 10, 0, 0, 0, this));
        card.addView(stateRow);

        boolean liveTmux = agent.task != null
                && agent.task.active
                && "tmux-compatibility".equals(agent.task.adapter)
                && agent.capabilities.terminal;
        boolean liveDirect = directTerminal(agent);
        boolean liveTerminal = liveTmux || liveDirect;
        boolean recoverable = !liveTerminal && agent.capabilities.recover;
        String terminalLabel = liveTmux
                ? "查看实时终端并输入"
                : liveDirect
                    ? "查看状态并向原始 CLI 输入"
                    : recoverable
                        ? "恢复原会话并打开终端"
                        : "等待可安全控制的 CLI 终端";
        TextView terminal = UiKit.action(this, terminalLabel, liveTerminal || recoverable);
        terminal.setEnabled(liveTerminal || recoverable);
        terminal.setAlpha(liveTerminal || recoverable ? 1f : 0.55f);
        if (liveTerminal) terminal.setOnClickListener(view -> showTerminal(agent));
        else if (recoverable) terminal.setOnClickListener(view -> recoverAgent(agent, terminal));
        card.addView(terminal, UiKit.margins(-1, -2, 0, 16, 0, 0, this));
        if (hasProviderHistory(agent)) {
            TextView history = UiKit.action(this, "查看会话历史", false);
            history.setOnClickListener(view -> showHistory(agent));
            card.addView(history, UiKit.margins(-1, -2, 0, 8, 0, 0, this));
        }
        if (agent.capabilities.manage) {
            TextView edit = UiKit.action(this, "修改 Agent 名称与显示名称", false);
            edit.setOnClickListener(view -> showEditAgentDialog(agent));
            card.addView(edit, UiKit.margins(-1, -2, 0, 8, 0, 0, this));
            TextView remove = UiKit.action(this, "从 Agent Console 删除", false);
            remove.setTextColor(UiKit.DANGER);
            remove.setOnClickListener(view -> confirmRemoveAgent(agent));
            card.addView(remove, UiKit.margins(-1, -2, 0, 8, 0, 0, this));
        }
        return card;
    }

    private void showEditAgentDialog(Models.Agent agent) {
        if (previewMode) {
            toast("预览模式不会修改电脑端配置。");
            return;
        }
        LinearLayout form = UiKit.vertical(this);
        int side = UiKit.dp(this, 22);
        form.setPadding(side, UiKit.dp(this, 8), side, 0);
        TextView nameLabel = UiKit.text(this, "Agent 名称", 12, UiKit.MUTED, Typeface.BOLD);
        form.addView(nameLabel, UiKit.margins(-1, -2, 0, 0, 0, 7, this));
        EditText name = input("Agent 名称", false);
        name.setSingleLine(true);
        name.setFilters(new InputFilter[] { new InputFilter.LengthFilter(100) });
        name.setText(agent.name);
        name.setSelection(name.length());
        form.addView(name);
        TextView displayLabel = UiKit.text(this, "显示名称（终端标题）", 12, UiKit.MUTED, Typeface.BOLD);
        form.addView(displayLabel, UiKit.margins(-1, -2, 0, 14, 0, 7, this));
        EditText displayName = input("显示名称", false);
        displayName.setSingleLine(true);
        displayName.setFilters(new InputFilter[] { new InputFilter.LengthFilter(120) });
        displayName.setText(empty(agent.displayName, agent.name));
        displayName.setSelection(displayName.length());
        form.addView(displayName);
        TextView hint = UiKit.text(this, "这里只改变 Agent Console 中的名称和终端显示标题，不会重命名 tmux Session。", 11, UiKit.MUTED, Typeface.NORMAL);
        hint.setLineSpacing(0, 1.15f);
        form.addView(hint, UiKit.margins(-1, -2, 0, 10, 0, 0, this));

        AlertDialog dialog = new AlertDialog.Builder(this)
                .setTitle("修改 Agent")
                .setView(form)
                .setNegativeButton("取消", null)
                .setPositiveButton("保存", null)
                .create();
        dialog.setOnShowListener(ignored -> {
            TextView save = dialog.getButton(AlertDialog.BUTTON_POSITIVE);
            save.setOnClickListener(view -> {
                String nextName = name.getText().toString().trim();
                String nextDisplayName = displayName.getText().toString().trim();
                if (nextName.isEmpty()) {
                    name.setError("请输入 Agent 名称。");
                    return;
                }
                if (nextDisplayName.isEmpty()) {
                    displayName.setError("请输入显示名称。");
                    return;
                }
                setBusy(save, true, "保存中…");
                submitIo(() -> {
                    ensureFreshSession();
                    Models.AgentUpdate updated = client.updateAgent(
                            session, identity, agent.id, nextName, nextDisplayName);
                    Models.Dashboard refreshed = null;
                    try {
                        refreshed = client.dashboard(session, identity);
                    } catch (Exception refreshError) {
                        Log.w("AgentConsoleMobile", "Agent was updated but the immediate dashboard refresh failed", refreshError);
                    }
                    return new Object[] { updated, refreshed };
                }, result -> {
                    Models.AgentUpdate updated = (Models.AgentUpdate) result[0];
                    Models.Dashboard refreshed = (Models.Dashboard) result[1];
                    dialog.dismiss();
                    if (screen != Screen.DASHBOARD) return;
                    if (refreshed != null) dashboard = refreshed;
                    else replaceAgentNamesLocally(updated);
                    chooseInitialSelection();
                    renderDashboardBody();
                    toast(refreshed == null
                            ? "名称已保存；列表将在网络恢复后再次同步。"
                            : "Agent 名称已更新");
                }, error -> {
                    if (!dialog.isShowing()) return;
                    setBusy(save, false, "保存");
                    toast("保存失败：" + friendlyError(error), Toast.LENGTH_LONG);
                });
            });
        });
        dialog.show();
    }

    private void confirmRemoveAgent(Models.Agent agent) {
        if (previewMode) {
            toast("预览模式不会删除电脑端配置。");
            return;
        }
        new AlertDialog.Builder(this)
                .setTitle("从 Agent Console 删除？")
                .setMessage("将只移除“" + agent.name + "”的管理记录。正在运行的 tmux 和 CLI 不会停止，会话历史文件也不会删除；以后可以重新发现并添加它。")
                .setNegativeButton("取消", null)
                .setPositiveButton("仅移出 Agent Console", (ignored, which) -> removeManagedAgent(agent))
                .show();
    }

    private void removeManagedAgent(Models.Agent agent) {
        toast("正在移除 Agent 管理记录…");
        submitIo(() -> {
            ensureFreshSession();
            Models.AgentRemoval removed = client.removeAgent(session, identity, agent.id);
            Models.Dashboard refreshed = null;
            try {
                refreshed = client.dashboard(session, identity);
            } catch (Exception refreshError) {
                Log.w("AgentConsoleMobile", "Agent was removed but the immediate dashboard refresh failed", refreshError);
            }
            return new Object[] { removed, refreshed };
        }, result -> {
            Models.AgentRemoval removed = (Models.AgentRemoval) result[0];
            Models.Dashboard refreshed = (Models.Dashboard) result[1];
            if (screen != Screen.DASHBOARD) return;
            if (refreshed != null) dashboard = refreshed;
            else removeAgentLocally(removed.agentId);
            if (removed.agentId.equals(selectedAgentId)) {
                selectedAgentId = null;
                selectedProjectId = dashboard.project(agent.projectId) == null ? null : agent.projectId;
                selectedGroupId = null;
                showAllAgents = false;
            }
            chooseInitialSelection();
            renderDashboardBody();
            toast(removed.processPreserved
                    ? "已从 Agent Console 移除；tmux 和 CLI 仍在运行。"
                    : "已从 Agent Console 移除。", Toast.LENGTH_LONG);
        }, error -> {
            if (screen == Screen.DASHBOARD) toast("删除失败：" + friendlyError(error), Toast.LENGTH_LONG);
        });
    }

    private void replaceAgentNamesLocally(Models.AgentUpdate update) {
        if (dashboard == null) return;
        List<Models.Agent> agents = new ArrayList<>();
        for (Models.Agent agent : dashboard.agents) {
            if (!agent.id.equals(update.agentId)) {
                agents.add(agent);
                continue;
            }
            agents.add(new Models.Agent(
                    agent.id, agent.projectId, agent.order, update.name, update.displayName,
                    agent.kind, agent.cli, agent.emoji, agent.color, agent.status, agent.pid,
                    agent.sessionId, agent.tmuxSession, agent.updatedAt, agent.createdAt,
                    agent.workingDirectory, agent.goal, agent.note, agent.firstPrompt,
                    agent.latestPrompt, agent.lastCompletedResponse, agent.task, agent.capabilities
            ));
        }
        dashboard = new Models.Dashboard(dashboard.capturedAt, dashboard.groups, dashboard.projects, agents);
    }

    private void removeAgentLocally(String agentId) {
        if (dashboard == null) return;
        List<Models.Agent> agents = new ArrayList<>();
        for (Models.Agent agent : dashboard.agents) if (!agent.id.equals(agentId)) agents.add(agent);
        dashboard = new Models.Dashboard(dashboard.capturedAt, dashboard.groups, dashboard.projects, agents);
    }

    private View snippet(String label, String value) {
        LinearLayout box = UiKit.vertical(this);
        box.setPadding(UiKit.dp(this, 12), UiKit.dp(this, 10), UiKit.dp(this, 12), UiKit.dp(this, 11));
        box.setBackground(UiKit.background(Color.rgb(12, 19, 29), 10, UiKit.BORDER, 1, this));
        box.addView(UiKit.text(this, label, 10, UiKit.MUTED, Typeface.BOLD));
        TextView content = UiKit.text(this, empty(value, "暂无记录"), 13, value.isBlank() ? UiKit.MUTED : UiKit.TEXT, Typeface.NORMAL);
        content.setMaxLines(3);
        content.setLineSpacing(0, 1.12f);
        box.addView(content, UiKit.margins(-1, -2, 0, 6, 0, 0, this));
        return box;
    }

    private TextView providerBadge(String kind, String cli) {
        String symbol;
        int color;
        switch (kind) {
            case "codex": symbol = "◎"; color = Color.rgb(117, 205, 184); break;
            case "claude": symbol = "A"; color = Color.rgb(218, 143, 102); break;
            case "antigravity": symbol = "✦"; color = Color.rgb(123, 162, 245); break;
            default: symbol = "●"; color = UiKit.MUTED;
        }
        TextView badge = UiKit.text(this, symbol, 21, color, Typeface.BOLD);
        badge.setGravity(Gravity.CENTER);
        badge.setContentDescription(providerDisplayName(cli));
        badge.setBackground(UiKit.background(Color.rgb(12, 20, 30), 24, color, 1, this));
        return badge;
    }

    private static String sessionIdLabel(String cli) {
        if ("codex".equals(cli)) return "Codex UUID";
        if ("claude".equals(cli)) return "Claude 会话 ID";
        if ("gemini".equals(cli)) return "Gemini 会话 ID";
        if ("antigravity".equals(cli)) return "Antigravity 对话 ID";
        return "会话 ID";
    }

    private TextView statusChip(String value) {
        int color;
        String label;
        switch (value) {
            case "working": color = UiKit.SUCCESS; label = "● 运行中"; break;
            case "needs_attention": color = UiKit.WARNING; label = "● 需要处理"; break;
            case "problem": color = UiKit.DANGER; label = "● 异常"; break;
            case "completed": color = UiKit.ACCENT; label = "● 已完成"; break;
            default: color = UiKit.MUTED; label = "● 离线";
        }
        TextView chip = UiKit.text(this, label, 12, color, Typeface.BOLD);
        chip.setPadding(UiKit.dp(this, 10), UiKit.dp(this, 7), UiKit.dp(this, 10), UiKit.dp(this, 7));
        chip.setBackground(UiKit.background(Color.rgb(12, 20, 30), 20, color, 1, this));
        return chip;
    }

    /**
     * The directory lives in its own Dialog window, so Activity-level touch
     * dispatch cannot observe a swipe inside it. This dialog applies the same
     * classifier and converts a deliberate left-edge swipe into Dialog.cancel;
     * the cancel listener below then routes to the recent-Agent home.
     */
    private final class WorkstationDirectoryDialog extends ComponentDialog {
        private final EdgeBackGesturePolicy directoryEdgeBackGesture;

        WorkstationDirectoryDialog() {
            super(MainActivity.this, android.R.style.Theme_Material_NoActionBar);
            directoryEdgeBackGesture = newEdgeBackGesturePolicy();
            getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
                @Override
                public void handleOnBackPressed() {
                    commitDirectoryBack();
                }
            });
        }

        private void commitDirectoryBack() {
            if (!beginBackCommit()) return;
            cancel();
        }

        @Override
        public boolean dispatchTouchEvent(MotionEvent event) {
            int action = event.getActionMasked();
            boolean triggered = false;
            if (action == MotionEvent.ACTION_DOWN) {
                View decor = getWindow() == null ? null : getWindow().getDecorView();
                if (EdgeBackGesturePolicy.isInsideSystemBackGestureRegion(
                        event.getX(),
                        currentSystemGestureLeftInset(decor)
                )) {
                    directoryEdgeBackGesture.cancel();
                    return super.dispatchTouchEvent(event);
                }
                directoryEdgeBackGesture.onDown(event.getX(), event.getY(), event.getEventTime());
            } else if (action == MotionEvent.ACTION_MOVE) {
                directoryEdgeBackGesture.onMove(event.getX(), event.getY(), event.getEventTime());
            } else if (action == MotionEvent.ACTION_UP) {
                triggered = directoryEdgeBackGesture.onUp(event.getX(), event.getY(), event.getEventTime());
            } else if (action == MotionEvent.ACTION_CANCEL || action == MotionEvent.ACTION_POINTER_DOWN) {
                directoryEdgeBackGesture.cancel();
            }

            if (!triggered) return super.dispatchTouchEvent(event);

            MotionEvent cancelled = MotionEvent.obtain(event);
            cancelled.setAction(MotionEvent.ACTION_CANCEL);
            super.dispatchTouchEvent(cancelled);
            cancelled.recycle();
            directoryEdgeBackGesture.cancel();
            commitDirectoryBack();
            return true;
        }
    }

    private void showDrawer() {
        if (dashboard == null) return;
        Dialog dialog = new WorkstationDirectoryDialog();
        // Android Back and the directory's edge gesture both call cancel(), so
        // they share the exact directory -> recent-home route. Explicit tree
        // selections use dismiss() and therefore keep their chosen target.
        dialog.setOnCancelListener(ignored -> showHomeDashboard());
        LinearLayout content = UiKit.vertical(this);
        content.setPadding(UiKit.dp(this, 18), UiKit.dp(this, 22), UiKit.dp(this, 14), UiKit.dp(this, 20));
        content.setBackgroundColor(Color.rgb(10, 16, 24));
        LinearLayout heading = UiKit.horizontal(this);
        TextView title = UiKit.text(this, "工作站目录", 21, UiKit.TEXT, Typeface.BOLD);
        heading.addView(title, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        TextView close = toolbarButton("×", view -> {
            dialog.dismiss();
            showHomeDashboard();
        });
        close.setContentDescription("收起工作站目录并返回首页");
        close.setTextSize(24);
        close.setBackground(UiKit.background(UiKit.PANEL_ALT, 21, UiKit.BORDER, 1, this));
        heading.addView(close, new LinearLayout.LayoutParams(UiKit.dp(this, 42), UiKit.dp(this, 42)));
        content.addView(heading);
        TextView hint = UiKit.text(this, "大类 / Project / Agent", 11, UiKit.MUTED, Typeface.NORMAL);
        content.addView(hint, UiKit.margins(-1, -2, 0, 4, 0, 12, this));
        TextView create = UiKit.action(this, "＋ 在 tmux 中新建 Agent", true);
        create.setContentDescription("选择 Project 和 AI CLI，在独立 tmux 中新建 Agent");
        create.setOnClickListener(view -> {
            dialog.dismiss();
            showCreateAgent();
        });
        content.addView(create, UiKit.margins(-1, -2, 0, 0, 0, 12, this));
        boolean noTreeSelection = selectedGroupId == null && selectedProjectId == null && selectedAgentId == null;
        TextView home = drawerRow("⌂  首页 · 最近常用", 0, UiKit.ACCENT, noTreeSelection && !showAllAgents);
        home.setOnClickListener(view -> {
            dialog.dismiss();
            showHomeDashboard();
        });
        content.addView(home);
        TextView all = drawerRow("全部 Agent", 0, UiKit.ACCENT, noTreeSelection && showAllAgents);
        all.setOnClickListener(view -> {
            selectedGroupId = null;
            selectedProjectId = null;
            selectedAgentId = null;
            showAllAgents = true;
            dialog.dismiss();
            if (dashboardScroll != null) dashboardScroll.scrollTo(0, 0);
            renderDashboardBody();
        });
        content.addView(all);
        UiKit.addDivider(content, 0);
        ScrollView treeScroll = new ScrollView(this);
        LinearLayout tree = UiKit.vertical(this);
        View[] selectedAgentRow = new View[1];
        treeScroll.addView(tree, new ScrollView.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        for (Models.ProjectGroup group : dashboard.groups) {
            TextView groupRow = drawerRow("▾  " + group.name, 0, UiKit.TEXT, group.id.equals(selectedGroupId));
            groupRow.setOnClickListener(view -> {
                selectedGroupId = group.id;
                selectedProjectId = null;
                selectedAgentId = null;
                showAllAgents = false;
                dialog.dismiss();
                renderDashboardBody();
            });
            tree.addView(groupRow);
            for (Models.Project project : dashboard.projectsIn(group.id)) {
                int color = UiKit.safeColor(project.color, UiKit.ACCENT);
                TextView projectRow = drawerRow("◆  " + project.name, 16, color, project.id.equals(selectedProjectId));
                projectRow.setOnClickListener(view -> {
                    selectedGroupId = null;
                    selectedProjectId = project.id;
                    selectedAgentId = null;
                    showAllAgents = false;
                    dialog.dismiss();
                    renderDashboardBody();
                });
                tree.addView(projectRow);
                for (Models.Agent agent : dashboard.agentsIn(project.id)) {
                    String prefix = providerSymbol(agent.kind);
                    boolean selected = agent.id.equals(selectedAgentId);
                    View agentRow = drawerAgentRow(agent, prefix, selected);
                    if (selected) selectedAgentRow[0] = agentRow;
                    agentRow.setOnClickListener(view -> {
                        selectAgent(agent.id, true);
                        dialog.dismiss();
                        renderDashboardBody();
                    });
                    tree.addView(agentRow);
                }
            }
        }
        content.addView(treeScroll, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
        UiKit.addDivider(content, 0);
        TextView forget = UiKit.action(this, previewMode ? "退出预览" : "断开并清除手机会话", false);
        forget.setTextColor(UiKit.DANGER);
        forget.setOnClickListener(view -> {
            dialog.dismiss();
            if (previewMode) {
                finish();
            } else {
                new AlertDialog.Builder(this)
                        .setTitle("断开手机？")
                        .setMessage("这会删除手机上加密保存的登录会话。电脑端仍可单独撤销此设备。")
                        .setNegativeButton("取消", null)
                        .setPositiveButton("断开", (ignored, which) -> {
                            clearStoredMobileSession();
                            session = null;
                            dashboard = null;
                            showOnboarding(null);
                        })
                        .show();
            }
        });
        content.addView(forget);
        dialog.setContentView(content);
        dialog.show();
        Window window = dialog.getWindow();
        if (window != null) {
            int width = Math.min(UiKit.dp(this, 370), Math.round(getResources().getDisplayMetrics().widthPixels * 0.9f));
            window.setLayout(width, ViewGroup.LayoutParams.MATCH_PARENT);
            window.setGravity(Gravity.START);
            window.setDimAmount(0.55f);
            window.addFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND);
            window.setStatusBarColor(UiKit.BG);
            window.setNavigationBarColor(UiKit.BG);
        }
        if (selectedAgentRow[0] != null) {
            centerDrawerRowAfterLayout(treeScroll, tree, selectedAgentRow[0]);
        }
    }

    private void centerDrawerRowAfterLayout(ScrollView scroll, View content, View selectedRow) {
        scroll.getViewTreeObserver().addOnGlobalLayoutListener(new ViewTreeObserver.OnGlobalLayoutListener() {
            @Override
            public void onGlobalLayout() {
                if (scroll.getHeight() <= 0 || content.getHeight() <= 0 || selectedRow.getHeight() <= 0) return;
                ViewTreeObserver observer = scroll.getViewTreeObserver();
                if (observer.isAlive()) observer.removeOnGlobalLayoutListener(this);
                scroll.scrollTo(0, DrawerScrollPolicy.centeredOffset(
                        selectedRow.getTop(),
                        selectedRow.getHeight(),
                        scroll.getHeight(),
                        content.getHeight()
                ));
            }
        });
    }

    private TextView drawerRow(String text, int indentDp, int color, boolean selected) {
        TextView row = UiKit.text(this, text, 14, color, selected ? Typeface.BOLD : Typeface.NORMAL);
        row.setMinimumHeight(UiKit.dp(this, 43));
        row.setPadding(UiKit.dp(this, 12 + indentDp), UiKit.dp(this, 8), UiKit.dp(this, 10), UiKit.dp(this, 8));
        if (selected) row.setBackground(UiKit.background(Color.rgb(25, 40, 57), 10, UiKit.ACCENT, 1, this));
        row.setClickable(true);
        return row;
    }

    private View drawerAgentRow(Models.Agent agent, String prefix, boolean selected) {
        LinearLayout row = UiKit.horizontal(this);
        row.setMinimumHeight(UiKit.dp(this, 43));
        row.setPadding(UiKit.dp(this, 46), UiKit.dp(this, 7), UiKit.dp(this, 9), UiKit.dp(this, 7));
        if (selected) row.setBackground(UiKit.background(Color.rgb(25, 40, 57), 10, UiKit.ACCENT, 1, this));
        row.setClickable(true);

        TextView name = UiKit.text(this, prefix + "  " + agent.name, 14, selected ? UiKit.TEXT : UiKit.MUTED,
                selected ? Typeface.BOLD : Typeface.NORMAL);
        name.setMaxLines(2);
        row.addView(name, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));

        int color = agentStatusColor(agent.status);
        TextView state = UiKit.text(this, agentStatusLabel(agent.status), 10, color, Typeface.BOLD);
        state.setGravity(Gravity.CENTER);
        state.setPadding(UiKit.dp(this, 7), UiKit.dp(this, 4), UiKit.dp(this, 7), UiKit.dp(this, 4));
        state.setBackground(UiKit.background(Color.rgb(12, 20, 30), 12, color, 1, this));
        row.addView(state, UiKit.margins(-2, -2, 8, 0, 0, 0, this));
        return row;
    }

    private void recoverAgent(Models.Agent agent, TextView button) {
        if (previewMode) {
            toast("预览模式：未启动真实 CLI。", Toast.LENGTH_SHORT);
            return;
        }
        if (screen != Screen.DASHBOARD || session == null) return;
        selectAgent(agent.id, true);
        int token = screenGeneration;
        button.setEnabled(false);
        button.setAlpha(0.55f);
        button.setText("正在恢复并验证…");
        submitIo(() -> {
            ensureFreshSession();
            client.recoverAgent(session, identity, agent.id);
            return client.dashboard(session, identity);
        }, updated -> {
            if (screen != Screen.DASHBOARD || token != screenGeneration) return;
            dashboardRefreshFailures = 0;
            dashboard = updated;
            Models.Agent recovered = dashboard.agent(agent.id);
            renderDashboardBody();
            if (recovered != null
                    && recovered.task != null
                    && recovered.task.active
                    && recovered.capabilities.terminal) {
                showTerminal(recovered);
            } else {
                toast("恢复命令已启动，电脑端正在验证新的 CLI 进程。", Toast.LENGTH_LONG);
            }
        }, error -> {
            if (screen != Screen.DASHBOARD || token != screenGeneration) return;
            button.setEnabled(true);
            button.setAlpha(1f);
            button.setText("恢复原会话并打开终端");
            toast("恢复失败：" + friendlyError(error), Toast.LENGTH_LONG);
        });
    }

    private void showTerminal(Models.Agent agent) {
        if (agent.task == null) return;
        selectAgent(agent.id, true);
        boolean direct = directTerminal(agent);
        terminalAgent = agent;
        terminalTaskStatus = agent.task.status;
        terminalTaskVersion = agent.task.version;
        screen = Screen.TERMINAL;
        int token = ++screenGeneration;
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        LinearLayout page = UiKit.vertical(this);
        page.setBackgroundColor(UiKit.BG);
        LinearLayout toolbar = UiKit.horizontal(this);
        toolbar.setPadding(UiKit.dp(this, 7), 0, UiKit.dp(this, 12), 0);
        toolbar.setBackgroundColor(Color.rgb(11, 17, 26));
        toolbar.addView(toolbarButton("‹", view -> returnToAgentIntroduction(terminalAgent)),
                new LinearLayout.LayoutParams(UiKit.dp(this, 48), UiKit.dp(this, 48)));
        LinearLayout titles = UiKit.vertical(this);
        titles.addView(UiKit.text(this, agent.name, 16, UiKit.TEXT, Typeface.BOLD));
        terminalStateView = UiKit.text(this, "● 正在连接终端画面", 10, UiKit.WARNING, Typeface.NORMAL);
        titles.addView(terminalStateView, UiKit.margins(-1, -2, 0, 3, 0, 0, this));
        toolbar.addView(titles, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        if (hasProviderHistory(agent)) {
            TextView history = toolbarButton("历史", null);
            history.setOnClickListener(view -> showHistory(terminalAgent));
            history.setTextSize(11);
            history.setTextColor(UiKit.ACCENT);
            toolbar.addView(history, new LinearLayout.LayoutParams(UiKit.dp(this, 58), UiKit.dp(this, 44)));
        }
        if (agent.capabilities.interrupt) {
            TextView stop = toolbarButton("中断", view -> confirmInterrupt(token));
            stop.setTextSize(12);
            stop.setTextColor(UiKit.DANGER);
            toolbar.addView(stop, new LinearLayout.LayoutParams(UiKit.dp(this, 58), UiKit.dp(this, 44)));
        }
        page.addView(toolbar, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, UiKit.dp(this, 58)));

        LinearLayout latestReplyBar = UiKit.horizontal(this);
        latestReplyBar.setPadding(UiKit.dp(this, 12), UiKit.dp(this, 5), UiKit.dp(this, 10), UiKit.dp(this, 5));
        latestReplyBar.setBackgroundColor(Color.rgb(13, 23, 34));
        TextView latestReplyHint = UiKit.text(this, "本轮 Agent 已完成", 11, UiKit.SUCCESS, Typeface.BOLD);
        latestReplyBar.addView(latestReplyHint, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        terminalLatestReplyView = UiKit.action(this, "查看最新回复", false);
        terminalLatestReplyView.setTextSize(12);
        terminalLatestReplyView.setMinHeight(UiKit.dp(this, 36));
        terminalLatestReplyView.setPadding(UiKit.dp(this, 10), UiKit.dp(this, 6), UiKit.dp(this, 10), UiKit.dp(this, 6));
        terminalLatestReplyView.setContentDescription("以 Markdown 和 LaTeX 查看最新完整回复");
        terminalLatestReplyView.setOnClickListener(view -> openLatestMessageDocument());
        latestReplyBar.addView(terminalLatestReplyView,
                new LinearLayout.LayoutParams(UiKit.dp(this, 126), UiKit.dp(this, 36)));
        terminalLatestReplyBar = latestReplyBar;
        page.addView(latestReplyBar, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
        ));
        updateLatestReplyAction(terminalTaskStatus, terminalTaskVersion);

        terminalVerticalScroll = new StableTerminalScrollView(this);
        terminalFrameLoaded = false;
        terminalFollowBottom = true;
        terminalApplyingFrame = false;
        terminalSelectionActive = false;
        terminalPendingFrameContent = null;
        ScrollView vertical = terminalVerticalScroll;
        vertical.setFillViewport(true);
        vertical.setBackgroundColor(Color.rgb(3, 6, 10));
        HorizontalScrollView horizontal = new HorizontalScrollView(this);
        horizontal.setFillViewport(true);
        terminalFrameView = UiKit.text(this,
                direct ? "正在核验原始 CLI 进程与桌面终端窗口…" : "正在获取经过验证的 tmux 窗格…",
                12, Color.rgb(210, 224, 217), Typeface.NORMAL);
        terminalFrameView.setTypeface(Typeface.MONOSPACE);
        terminalFrameView.setTextIsSelectable(true);
        terminalFrameView.setCustomSelectionActionModeCallback(terminalSelectionCallback());
        terminalFrameView.setGravity(Gravity.TOP | Gravity.START);
        terminalFrameView.setPadding(UiKit.dp(this, 14), UiKit.dp(this, 14), UiKit.dp(this, 14), UiKit.dp(this, 22));
        terminalFrameView.setMinWidth(getResources().getDisplayMetrics().widthPixels);
        horizontal.addView(terminalFrameView, new HorizontalScrollView.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        vertical.addView(horizontal, new ScrollView.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        vertical.setOnScrollChangeListener((view, scrollX, scrollY, oldScrollX, oldScrollY) -> {
            if (terminalApplyingFrame || terminalVerticalScroll != view) return;
            View child = vertical.getChildAt(0);
            int contentHeight = child == null ? 0 : child.getHeight();
            terminalFollowBottom = TerminalScrollPolicy.shouldFollowBottom(
                    scrollY,
                    vertical.getHeight(),
                    contentHeight,
                    UiKit.dp(this, 48)
            );
        });
        page.addView(vertical, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));

        terminalCtrlLatched = false;
        terminalWriteInFlight = false;
        HorizontalScrollView shortcutScroll = new HorizontalScrollView(this);
        shortcutScroll.setHorizontalScrollBarEnabled(false);
        shortcutScroll.setBackgroundColor(Color.rgb(12, 18, 27));
        LinearLayout shortcuts = UiKit.horizontal(this);
        shortcuts.setPadding(UiKit.dp(this, 10), UiKit.dp(this, 7), UiKit.dp(this, 10), UiKit.dp(this, 2));
        TextView tab = terminalShortcut("Tab");
        tab.setOnClickListener(view -> sendTerminalKeyAction(tab, token, "tab", false));
        shortcuts.addView(tab, UiKit.margins(48, 40, 0, 0, 3, 0, this));
        TextView enter = terminalShortcut("Enter");
        enter.setOnClickListener(view -> sendTerminalKeyAction(enter, token, "enter", false));
        shortcuts.addView(enter, UiKit.margins(56, 40, 0, 0, 3, 0, this));
        terminalCtrlView = terminalShortcut("Ctrl");
        terminalCtrlView.setOnClickListener(view -> {
            terminalCtrlLatched = !terminalCtrlLatched;
            updateTerminalCtrlView();
        });
        shortcuts.addView(terminalCtrlView, UiKit.margins(80, 40, 0, 0, 3, 0, this));
        TextView status = terminalShortcut("/status");
        status.setOnClickListener(view -> sendTerminalPreset(status, token, "/status"));
        shortcuts.addView(status, UiKit.margins(68, 40, 0, 0, 3, 0, this));
        TextView fork = terminalShortcut("/fork");
        fork.setOnClickListener(view -> sendTerminalPreset(fork, token, "/fork"));
        shortcuts.addView(fork, UiKit.margins(60, 40, 0, 0, 3, 0, this));
        TextView escape = terminalShortcut("Esc");
        escape.setOnClickListener(view -> sendTerminalKeyAction(escape, token, "escape", false));
        shortcuts.addView(escape, UiKit.margins(48, 40, 0, 0, 0, 0, this));
        for (TextView shortcut : new TextView[] { tab, enter, terminalCtrlView, status, fork, escape }) {
            shortcut.setEnabled(agent.capabilities.message);
            shortcut.setAlpha(agent.capabilities.message ? 1f : 0.45f);
        }
        shortcutScroll.addView(shortcuts, new HorizontalScrollView.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT));
        page.addView(shortcutScroll, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT));

        LinearLayout composer = UiKit.horizontal(this);
        composer.setPadding(UiKit.dp(this, 10), UiKit.dp(this, 9), UiKit.dp(this, 10), UiKit.dp(this, 10));
        composer.setBackgroundColor(Color.rgb(12, 18, 27));
        terminalInput = input("向 CLI 输入命令…", false);
        // A command is one atomic terminal message. Keep the composer single-line so the
        // keyboard action cannot silently insert a newline instead of sending it.
        terminalInput.setSingleLine(true);
        terminalInput.setImeOptions(EditorInfo.IME_ACTION_SEND);
        terminalInput.setEnabled(agent.capabilities.message);
        composer.addView(terminalInput, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        TextView multiline = UiKit.action(this, "≡", false);
        multiline.setTextSize(20);
        multiline.setGravity(Gravity.CENTER);
        multiline.setContentDescription("打开全屏多行编辑器");
        boolean multilineEnabled = agent.capabilities.message && !direct;
        multiline.setEnabled(multilineEnabled);
        multiline.setAlpha(multilineEnabled ? 1f : 0.45f);
        if (multilineEnabled) {
            multiline.setOnClickListener(view -> showMultilineTerminalEditor(token));
        } else if (agent.capabilities.message) {
            multiline.setContentDescription("当前非 tmux 终端不支持安全的多行提交");
        }
        composer.addView(multiline, UiKit.margins(46, -1, 8, 0, 0, 0, this));
        TextView send = UiKit.action(this, "发送", true);
        send.setEnabled(agent.capabilities.message);
        send.setAlpha(agent.capabilities.message ? 1f : 0.45f);
        send.setOnClickListener(view -> sendTerminalMessage(send, token));
        terminalInput.setOnEditorActionListener((view, actionId, event) -> {
            if (actionId == EditorInfo.IME_ACTION_SEND) {
                sendTerminalMessage(send, token);
                return true;
            }
            return false;
        });
        composer.addView(send, UiKit.margins(76, -1, 8, 0, 0, 0, this));
        page.addView(composer, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        replaceContent(page);
        pollTerminalFrame(token, 0);
    }

    private void updateLatestReplyAction(String status, int version) {
        if (status != null && !status.isBlank()) terminalTaskStatus = status;
        if (version > 0) terminalTaskVersion = version;
        if (terminalLatestReplyBar == null) return;
        boolean visible = "completed".equals(terminalTaskStatus)
                && hasProviderHistory(terminalAgent);
        terminalLatestReplyBar.setVisibility(visible ? View.VISIBLE : View.GONE);
        if (terminalLatestReplyView != null) {
            terminalLatestReplyView.setEnabled(visible);
            terminalLatestReplyView.setAlpha(visible ? 1f : 0.5f);
        }
    }

    private void showMultilineTerminalEditor(int token) {
        if (screen != Screen.TERMINAL
                || token != screenGeneration
                || terminalAgent == null
                || terminalAgent.task == null
                || !terminalAgent.capabilities.message) return;
        if (directTerminal(terminalAgent)) {
            toast("未使用 tmux 的终端暂不支持安全的多行提交。", Toast.LENGTH_LONG);
            return;
        }
        if (multilineTerminalOverlay != null) return;

        if (terminalCtrlLatched) {
            terminalCtrlLatched = false;
            updateTerminalCtrlView();
        }

        FrameLayout overlay = new FrameLayout(this);
        overlay.setBackgroundColor(UiKit.BG);
        overlay.setElevation(UiKit.dp(this, 24));

        EditText editor = input("输入多行内容…", false);
        editor.setTextSize(16);
        editor.setGravity(Gravity.TOP | Gravity.START);
        editor.setSingleLine(false);
        editor.setHorizontallyScrolling(false);
        editor.setMinLines(5);
        editor.setMaxLines(Integer.MAX_VALUE);
        editor.setInputType(InputType.TYPE_CLASS_TEXT
                | InputType.TYPE_TEXT_FLAG_MULTI_LINE);
        editor.setImeOptions(EditorInfo.IME_ACTION_NONE | EditorInfo.IME_FLAG_NO_ENTER_ACTION);
        // API 37 crashes in View.onDrawScrollBars when scrollbar fading is
        // disabled on this programmatically created EditText. Disable that
        // framework drawable and render a small persistent sibling thumb below.
        editor.setVerticalScrollBarEnabled(false);
        editor.setOverScrollMode(View.OVER_SCROLL_IF_CONTENT_SCROLLS);
        editor.setCustomSelectionActionModeCallback(multilineTerminalSelectionCallback());
        editor.setPadding(UiKit.dp(this, 16), UiKit.dp(this, 16), UiKit.dp(this, 16), UiKit.dp(this, 16));
        String existingDraft = terminalInput == null ? "" : terminalInput.getText().toString();
        if (terminalInput != null) terminalInput.setText("");
        editor.setText(existingDraft);
        editor.setSelection(editor.length());
        FrameLayout.LayoutParams editorParams = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        );
        editorParams.setMargins(
                UiKit.dp(this, 14),
                UiKit.dp(this, 68),
                UiKit.dp(this, 14),
                UiKit.dp(this, 86)
        );
        overlay.addView(editor, editorParams);

        View scrollThumb = new View(this);
        scrollThumb.setClickable(false);
        scrollThumb.setFocusable(false);
        scrollThumb.setContentDescription("多行编辑器滚动位置");
        scrollThumb.setVisibility(View.INVISIBLE);
        scrollThumb.setBackground(UiKit.background(
                Color.rgb(125, 151, 178),
                2,
                Color.TRANSPARENT,
                0,
                this
        ));
        FrameLayout.LayoutParams initialThumbParams = new FrameLayout.LayoutParams(
                UiKit.dp(this, 4),
                UiKit.dp(this, 36),
                Gravity.TOP | Gravity.END
        );
        initialThumbParams.rightMargin = UiKit.dp(this, 20);
        initialThumbParams.topMargin = UiKit.dp(this, 74);
        overlay.addView(scrollThumb, initialThumbParams);

        Runnable updateScrollThumb = () -> updateMultilineScrollThumb(editor, scrollThumb);
        editor.setOnScrollChangeListener((view, scrollX, scrollY, oldScrollX, oldScrollY) -> updateScrollThumb.run());
        editor.addOnLayoutChangeListener((view, left, top, right, bottom, oldLeft, oldTop, oldRight, oldBottom) ->
                updateScrollThumb.run());
        editor.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence text, int start, int count, int after) {}
            @Override public void onTextChanged(CharSequence text, int start, int before, int count) {
                editor.post(updateScrollThumb);
            }
            @Override public void afterTextChanged(Editable editable) {}
        });

        LinearLayout header = UiKit.horizontal(this);
        header.setGravity(Gravity.CENTER_VERTICAL);
        header.setPadding(UiKit.dp(this, 16), UiKit.dp(this, 7), UiKit.dp(this, 16), UiKit.dp(this, 7));
        header.setBackgroundColor(Color.rgb(11, 17, 26));
        LinearLayout heading = UiKit.vertical(this);
        heading.addView(UiKit.text(this, "多行输入", 18, UiKit.TEXT, Typeface.BOLD));
        heading.addView(UiKit.text(this, "回车换行 · 返回手势关闭并丢弃", 10, UiKit.MUTED, Typeface.NORMAL));
        header.addView(heading, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
        ));
        FrameLayout.LayoutParams headerParams = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                UiKit.dp(this, 58),
                Gravity.TOP
        );
        overlay.addView(header, headerParams);

        LinearLayout actions = UiKit.horizontal(this);
        actions.setGravity(Gravity.CENTER);

        TextView clear = UiKit.action(this, "清空页面", false);
        clear.setGravity(Gravity.CENTER);
        clear.setTextSize(13);
        clear.setElevation(UiKit.dp(this, 10));
        clear.setContentDescription("清空多行编辑器中的全部内容");
        clear.setOnClickListener(view -> {
            editor.setText("");
            editor.requestFocus();
        });
        actions.addView(clear, new LinearLayout.LayoutParams(UiKit.dp(this, 112), UiKit.dp(this, 50)));

        TextView submit = UiKit.action(this, "提交", true);
        submit.setGravity(Gravity.CENTER);
        submit.setTextSize(14);
        submit.setElevation(UiKit.dp(this, 10));
        submit.setContentDescription("提交全部多行内容");
        submit.setOnClickListener(view -> {
            String message = editor.getText().toString();
            if (message.trim().isEmpty()) {
                editor.setError("请输入内容。");
                return;
            }
            sendTerminalTextAction(
                    submit,
                    token,
                    message,
                    false,
                    "提交中",
                    "多行内容已发送",
                    this::closeMultilineTerminalEditor
            );
        });
        LinearLayout.LayoutParams submitButtonParams = new LinearLayout.LayoutParams(
                UiKit.dp(this, 112),
                UiKit.dp(this, 50)
        );
        submitButtonParams.leftMargin = UiKit.dp(this, 10);
        actions.addView(submit, submitButtonParams);

        FrameLayout.LayoutParams actionParams = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                UiKit.dp(this, 50),
                Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL
        );
        actionParams.bottomMargin = UiKit.dp(this, 18);
        overlay.addView(actions, actionParams);

        ViewCompat.setOnApplyWindowInsetsListener(overlay, (view, insets) -> {
            Insets ime = insets.getInsets(WindowInsetsCompat.Type.ime());
            Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars());
            // root already applies the navigation-bar inset. Add only the
            // keyboard's remaining overlap so the editor and both actions sit
            // immediately above Gboard or Huawei's docked keyboard. Android
            // 8-10 continue to use adjustResize instead of double-applying it.
            int imeLift = ImeInsetPolicy.additionalBottomLift(
                    Build.VERSION.SDK_INT >= 30,
                    insets.isVisible(WindowInsetsCompat.Type.ime()),
                    ime.bottom,
                    bars.bottom
            );
            view.setPadding(0, 0, 0, imeLift);
            return insets;
        });

        multilineTerminalOverlay = overlay;
        multilineTerminalInput = editor;
        multilineTerminalSelectionActive = false;
        root.addView(overlay, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));
        ViewCompat.requestApplyInsets(overlay);
        editor.post(updateScrollThumb);
        editor.post(() -> {
            if (multilineTerminalInput != editor) return;
            editor.requestFocus();
            android.view.inputmethod.InputMethodManager keyboard =
                    (android.view.inputmethod.InputMethodManager) getSystemService(INPUT_METHOD_SERVICE);
            if (keyboard != null) keyboard.showSoftInput(editor, android.view.inputmethod.InputMethodManager.SHOW_IMPLICIT);
        });
    }

    private void updateMultilineScrollThumb(EditText editor, View thumb) {
        if (multilineTerminalInput != editor
                || multilineTerminalOverlay == null
                || editor.getLayout() == null
                || editor.getHeight() <= 0) return;
        int viewportSize = Math.max(
                0,
                editor.getHeight() - editor.getCompoundPaddingTop() - editor.getCompoundPaddingBottom()
        );
        int contentSize = editor.getLayout().getHeight();
        int trackInset = UiKit.dp(this, 7);
        int trackSize = Math.max(0, editor.getHeight() - trackInset * 2);
        ScrollThumbPolicy.Geometry geometry = ScrollThumbPolicy.geometry(
                viewportSize,
                contentSize,
                editor.getScrollY(),
                trackSize,
                UiKit.dp(this, 36)
        );
        if (!geometry.visible) {
            thumb.setVisibility(View.INVISIBLE);
            return;
        }
        FrameLayout.LayoutParams params = (FrameLayout.LayoutParams) thumb.getLayoutParams();
        params.height = geometry.size;
        params.topMargin = editor.getTop() + trackInset + geometry.offset;
        thumb.setLayoutParams(params);
        thumb.setVisibility(View.VISIBLE);
    }

    private void closeMultilineTerminalEditor() {
        EditText editor = multilineTerminalInput;
        FrameLayout overlay = multilineTerminalOverlay;
        multilineTerminalInput = null;
        multilineTerminalOverlay = null;
        multilineTerminalSelectionActive = false;
        if (editor != null) {
            editor.setText("");
            editor.clearFocus();
            android.view.inputmethod.InputMethodManager keyboard =
                    (android.view.inputmethod.InputMethodManager) getSystemService(INPUT_METHOD_SERVICE);
            if (keyboard != null) keyboard.hideSoftInputFromWindow(editor.getWindowToken(), 0);
        }
        if (overlay != null && overlay.getParent() == root) root.removeView(overlay);
    }

    private void pollTerminalFrame(int token, int failures) {
        pollTerminalFrame(token, failures, visibilityGeneration);
    }

    private void pollTerminalFrame(int token, int failures, int scheduledVisibilityGeneration) {
        if (!isVisiblePollingCurrent(scheduledVisibilityGeneration)
                || screen != Screen.TERMINAL
                || token != screenGeneration
                || terminalAgent == null
                || terminalAgent.task == null) return;
        if (markdownDocumentViewer != null && markdownDocumentViewer.isOpen()) {
            handler.postDelayed(
                    () -> pollTerminalFrame(token, failures, scheduledVisibilityGeneration),
                    500
            );
            return;
        }
        Models.Task requestedTask = terminalAgent.task;
        if (previewMode) {
            Models.TerminalFrame frame = PreviewData.terminalFrame(requestedTask.id);
            updateTerminalFrameContent(frame.content + previewTerminalSuffix);
            updateLatestReplyAction(frame.taskStatus, frame.taskVersion);
            terminalStateView.setText("● 实时 · " + formatTime(frame.capturedAt));
            terminalStateView.setTextColor(UiKit.SUCCESS);
            handler.postDelayed(
                    () -> pollTerminalFrame(token, 0, scheduledVisibilityGeneration),
                    1000
            );
            return;
        }
        submitIo(() -> {
            ensureFreshSession();
            return client.terminalFrame(session, identity, requestedTask.id);
        }, frame -> {
            if (!isVisiblePollingCurrent(scheduledVisibilityGeneration)
                    || screen != Screen.TERMINAL
                    || token != screenGeneration) return;
            updateTerminalFrameContent(frame.content);
            updateLatestReplyAction(frame.taskStatus, frame.taskVersion);
            terminalStateView.setText("● 实时 · " + formatTime(frame.capturedAt));
            terminalStateView.setTextColor(UiKit.SUCCESS);
            handler.postDelayed(
                    () -> pollTerminalFrame(token, 0, scheduledVisibilityGeneration),
                    1250
            );
        }, error -> {
            if (!isVisiblePollingCurrent(scheduledVisibilityGeneration)
                    || screen != Screen.TERMINAL
                    || token != screenGeneration) return;
            refreshTerminalBinding(
                    token,
                    failures + 1,
                    requestedTask.id,
                    error,
                    scheduledVisibilityGeneration
            );
        });
    }

    private void refreshTerminalBinding(
            int token,
            int failures,
            String failedTaskId,
            Throwable frameError,
            int scheduledVisibilityGeneration
    ) {
        if (!isVisiblePollingCurrent(scheduledVisibilityGeneration)
                || screen != Screen.TERMINAL
                || token != screenGeneration
                || terminalAgent == null) return;
        terminalStateView.setText(failures < 3
                ? "● 终端绑定可能已变化，正在同步"
                : "● 读取失败，正在同步 · " + compactStatusError(frameError));
        terminalStateView.setTextColor(UiKit.WARNING);
        String agentId = terminalAgent.id;
        submitIo(() -> {
            ensureFreshSession();
            return client.dashboard(session, identity);
        }, updated -> {
            if (!isVisiblePollingCurrent(scheduledVisibilityGeneration)
                    || screen != Screen.TERMINAL
                    || token != screenGeneration) return;
            dashboard = updated;
            Models.Agent refreshed = dashboard.agent(agentId);
            if (refreshed == null) {
                terminalStateView.setText("● 这个 Agent 已不在当前工作区");
                terminalStateView.setTextColor(UiKit.WARNING);
                return;
            }
            terminalAgent = refreshed;
            if (refreshed.task != null) updateLatestReplyAction(refreshed.task.status, refreshed.task.version);
            long delay = Math.min(5000, 800L + failures * 400L);
            if (refreshed.task == null || !refreshed.task.active || !refreshed.capabilities.terminal) {
                terminalStateView.setText("● 电脑端正在重新验证 CLI 终端");
                terminalStateView.setTextColor(UiKit.WARNING);
                handler.postDelayed(
                        () -> refreshTerminalBinding(
                                token,
                                failures + 1,
                                failedTaskId,
                                frameError,
                                scheduledVisibilityGeneration
                        ),
                        delay
                );
                return;
            }
            boolean taskChanged = !failedTaskId.equals(refreshed.task.id);
            terminalStateView.setText(taskChanged
                    ? "● 已同步新的终端绑定"
                    : "● 终端已重新验证，正在读取");
            terminalStateView.setTextColor(taskChanged ? UiKit.SUCCESS : UiKit.WARNING);
            handler.postDelayed(
                    () -> pollTerminalFrame(
                            token,
                            taskChanged ? 0 : failures,
                            scheduledVisibilityGeneration
                    ),
                    taskChanged ? 100 : delay
            );
        }, error -> {
            if (!isVisiblePollingCurrent(scheduledVisibilityGeneration)
                    || screen != Screen.TERMINAL
                    || token != screenGeneration) return;
            terminalStateView.setText("● 同步终端绑定失败 · " + compactStatusError(error));
            terminalStateView.setTextColor(UiKit.WARNING);
            long delay = Math.min(5000, 1200L + failures * 500L);
            handler.postDelayed(
                    () -> refreshTerminalBinding(
                            token,
                            failures + 1,
                            failedTaskId,
                            frameError,
                            scheduledVisibilityGeneration
                    ),
                    delay
            );
        });
    }

    private TextView terminalShortcut(String label) {
        TextView button = UiKit.action(this, label, false);
        button.setTextSize(12);
        button.setMinHeight(UiKit.dp(this, 40));
        button.setPadding(UiKit.dp(this, 9), UiKit.dp(this, 6), UiKit.dp(this, 9), UiKit.dp(this, 6));
        return button;
    }

    private void updateTerminalCtrlView() {
        if (terminalCtrlView == null) return;
        terminalCtrlView.setText(terminalCtrlLatched ? "Ctrl 已按住" : "Ctrl");
        terminalCtrlView.setTextColor(terminalCtrlLatched ? Color.rgb(6, 20, 31) : UiKit.TEXT);
        terminalCtrlView.setBackground(UiKit.background(
                terminalCtrlLatched ? UiKit.ACCENT : UiKit.PANEL_ALT,
                12,
                terminalCtrlLatched ? UiKit.ACCENT : UiKit.BORDER,
                1,
                this));
        if (terminalInput != null) {
            terminalInput.setHint(terminalCtrlLatched
                    ? "Ctrl 已按住：输入一个按键后点发送…"
                    : "向 CLI 输入命令…");
        }
    }

    private void sendTerminalPreset(TextView button, int token, String command) {
        sendTerminalTextAction(button, token, command, false, command + " 发送中", command + " 已发送");
    }

    private void sendTerminalMessage(TextView send, int token) {
        if (terminalAgent == null || terminalAgent.task == null) return;
        String message = terminalInput.getText().toString();
        if (message.trim().isEmpty()) {
            terminalInput.setError("请输入命令。");
            return;
        }
        if (terminalCtrlLatched) {
            String key = ctrlKeyForInput(message);
            if (key == null) {
                terminalInput.setError("Ctrl 已保持按下；请输入一个英文字母或 @ [ \\ ] ^ _ ?，或先释放 Ctrl。");
                return;
            }
            sendTerminalKeyAction(send, token, key, true);
            return;
        }
        sendTerminalTextAction(send, token, message, true, "发送中", "命令已发送");
    }

    private String ctrlKeyForInput(String input) {
        String value = input.trim();
        if (value.length() != 1) return null;
        char character = Character.toLowerCase(value.charAt(0));
        if (character >= 'a' && character <= 'z') return "ctrl:" + character;
        if ("@[\\]^_?".indexOf(character) >= 0) return "ctrl:" + character;
        return null;
    }

    private void sendTerminalTextAction(
            TextView button,
            int token,
            String message,
            boolean clearComposer,
            String busyLabel,
            String successLabel
    ) {
        sendTerminalTextAction(button, token, message, clearComposer, busyLabel, successLabel, null);
    }

    private void sendTerminalTextAction(
            TextView button,
            int token,
            String message,
            boolean clearComposer,
            String busyLabel,
            String successLabel,
            Runnable onSuccess
    ) {
        if (terminalAgent == null || terminalAgent.task == null || terminalWriteInFlight) {
            if (terminalWriteInFlight) toast("上一项终端输入仍在发送，请稍候。");
            return;
        }
        if (previewMode) {
            previewTerminalSuffix += "\n\n› " + message.trim() + "\n• 预览模式：命令未发送到真实电脑。";
            if (clearComposer) terminalInput.setText("");
            pollTerminalFrame(token, 0);
            if (onSuccess != null) onSuccess.run();
            return;
        }
        String idleLabel = button.getText().toString();
        String agentId = terminalAgent.id;
        terminalWriteInFlight = true;
        setBusy(button, true, busyLabel);
        submitIo(() -> {
            ensureFreshSession();
            Models.Dashboard current = client.dashboard(session, identity);
            Models.Agent currentAgent = current.agent(agentId);
            if (currentAgent == null || currentAgent.task == null || !currentAgent.task.active
                    || !currentAgent.capabilities.message) {
                throw new AgentConsoleClient.ClientException(
                        "TASK_NOT_ACTIONABLE",
                        "当前 AI CLI 暂时不能接收输入，请返回列表刷新后重试。",
                        null
                );
            }
            Models.Task currentTask = currentAgent.task;
            client.sendMessage(session, identity, currentTask.id, currentTask.version, message);
            return client.dashboard(session, identity);
        }, updated -> {
            if (screen != Screen.TERMINAL || token != screenGeneration) return;
            terminalWriteInFlight = false;
            dashboard = updated;
            Models.Agent refreshed = dashboard.agent(agentId);
            if (refreshed != null) {
                terminalAgent = refreshed;
                if (refreshed.task != null) updateLatestReplyAction(refreshed.task.status, refreshed.task.version);
            }
            if (clearComposer) terminalInput.setText("");
            setBusy(button, false, idleLabel);
            toast(successLabel);
            if (onSuccess != null) onSuccess.run();
        }, error -> {
            if (screen != Screen.TERMINAL || token != screenGeneration) return;
            terminalWriteInFlight = false;
            setBusy(button, false, idleLabel);
            toast(friendlyError(error));
            refreshTerminalAgent(token);
        });
    }

    private void sendTerminalKeyAction(TextView button, int token, String key, boolean clearComposer) {
        if (terminalAgent == null || terminalAgent.task == null || terminalWriteInFlight) {
            if (terminalWriteInFlight) toast("上一项终端输入仍在发送，请稍候。");
            return;
        }
        String display = "tab".equals(key)
                ? "Tab"
                : "enter".equals(key)
                    ? "Enter"
                    : "escape".equals(key)
                        ? "Esc"
                        : key.replace("ctrl:", "Ctrl+").toUpperCase(Locale.ROOT);
        if (previewMode) {
            previewTerminalSuffix += "\n\n• 预览模式：" + display + " 未发送到真实电脑。";
            if (clearComposer) terminalInput.setText("");
            pollTerminalFrame(token, 0);
            return;
        }
        String idleLabel = button.getText().toString();
        String agentId = terminalAgent.id;
        terminalWriteInFlight = true;
        setBusy(button, true, "发送中");
        submitIo(() -> {
            ensureFreshSession();
            Models.Dashboard current = client.dashboard(session, identity);
            Models.Agent currentAgent = current.agent(agentId);
            if (currentAgent == null || currentAgent.task == null || !currentAgent.task.active
                    || !currentAgent.capabilities.message) {
                throw new AgentConsoleClient.ClientException(
                        "TASK_NOT_ACTIONABLE",
                        "当前 AI CLI 暂时不能接收按键，请返回列表刷新后重试。",
                        null
                );
            }
            Models.Task currentTask = currentAgent.task;
            client.sendKey(session, identity, currentTask.id, currentTask.version, key);
            return client.dashboard(session, identity);
        }, updated -> {
            if (screen != Screen.TERMINAL || token != screenGeneration) return;
            terminalWriteInFlight = false;
            dashboard = updated;
            Models.Agent refreshed = dashboard.agent(agentId);
            if (refreshed != null) {
                terminalAgent = refreshed;
                if (refreshed.task != null) updateLatestReplyAction(refreshed.task.status, refreshed.task.version);
            }
            if (clearComposer) terminalInput.setText("");
            setBusy(button, false, idleLabel);
            toast(display + " 已发送");
        }, error -> {
            if (screen != Screen.TERMINAL || token != screenGeneration) return;
            terminalWriteInFlight = false;
            setBusy(button, false, idleLabel);
            toast(friendlyError(error));
            refreshTerminalAgent(token);
        });
    }

    private static boolean hasProviderHistory(Models.Agent agent) {
        return agent != null
                && agent.capabilities.view
                && ("codex".equals(agent.kind)
                || "claude".equals(agent.kind)
                || "antigravity".equals(agent.kind));
    }

    private void openLatestMessageDocument() {
        Models.Agent agent = terminalAgent;
        if (agent == null || agent.task == null || !"completed".equals(terminalTaskStatus)
                || !hasProviderHistory(agent)) return;
        int version = Math.max(terminalTaskVersion, agent.task.version);
        String cacheKey = "latest:" + agent.id + ":" + agent.task.id + ":" + version;
        openMessageDocument(
                agent,
                "latest",
                cacheKey,
                agent.name + " · 最新回复",
                "完整 Agent 回复 · Markdown + LaTeX"
        );
    }

    private void openHistoryMessageDocument(Models.HistoryEntry entry) {
        Models.Agent agent = historyAgent;
        if (agent == null || entry == null || !entry.id.matches("^history-[0-9]{1,16}$")) return;
        boolean user = "user".equals(entry.role);
        String owner = user ? "你" : providerDisplayName(agent.cli);
        String subtitle = owner + " · " + (entry.timestamp == null ? "时间未知" : formatTime(entry.timestamp));
        openMessageDocument(
                agent,
                entry.id,
                "history:" + agent.id + ":" + entry.id,
                agent.name + " · 历史消息",
                subtitle + " · Markdown + LaTeX"
        );
    }

    private void openMessageDocument(
            Models.Agent agent,
            String selector,
            String cacheKey,
            String title,
            String subtitle
    ) {
        if (markdownDocumentViewer == null || agent == null || !hasProviderHistory(agent)) return;
        if (markdownDocumentViewer.begin(cacheKey, title, subtitle)) return;
        long generation = markdownDocumentViewer.generation();
        if (previewMode) {
            handler.postDelayed(() -> {
                if (!markdownDocumentViewer.accepts(cacheKey, generation) || !markdownDocumentViewer.isOpen()) return;
                try {
                    LoadedMessageDocument document = loadCompleteMessageDocument(agent, selector, true);
                    markdownDocumentViewer.display(cacheKey, generation, document.content);
                } catch (Throwable error) {
                    markdownDocumentViewer.fail(cacheKey, generation, friendlyError(error));
                }
            }, 180);
            return;
        }
        submitIo(() -> {
            ensureFreshSession();
            return loadCompleteMessageDocument(agent, selector, false);
        }, document -> {
            if (!markdownDocumentViewer.accepts(cacheKey, generation) || !markdownDocumentViewer.isOpen()) return;
            markdownDocumentViewer.display(cacheKey, generation, document.content);
        }, error -> {
            if (!markdownDocumentViewer.accepts(cacheKey, generation) || !markdownDocumentViewer.isOpen()) return;
            markdownDocumentViewer.fail(cacheKey, generation, "完整消息读取失败：" + friendlyError(error));
        });
    }

    private LoadedMessageDocument loadCompleteMessageDocument(
            Models.Agent agent,
            String initialSelector,
            boolean preview
    ) throws Exception {
        final int maxDocumentUnits = 4 * 1024 * 1024;
        final int maxChunks = 48;
        String selector = initialSelector;
        int cursor = 0;
        String messageId = null;
        String role = null;
        String timestamp = null;
        String fingerprint = null;
        String provider = null;
        String sessionId = null;
        StringBuilder content = new StringBuilder();

        for (int chunkIndex = 0; chunkIndex < maxChunks; chunkIndex++) {
            Models.MessageDocumentChunk chunk = preview
                    ? PreviewData.messageDocument(agent.id, selector, cursor)
                    : client.messageDocument(session, identity, agent.id, selector, cursor);
            if (!agent.id.equals(chunk.agentId)
                    || !chunk.messageId.matches("^history-[0-9]{1,16}$")
                    || chunk.cursor != cursor
                    || chunk.fingerprint == null
                    || chunk.fingerprint.isBlank()) {
                throw new IllegalStateException("完整消息响应身份不一致。");
            }
            if (chunkIndex == 0) {
                if (!"latest".equals(initialSelector) && !initialSelector.equals(chunk.messageId)) {
                    throw new IllegalStateException("历史消息标识发生变化。");
                }
                if ("latest".equals(initialSelector) && !"assistant".equals(chunk.role)) {
                    throw new IllegalStateException("最新回复不是 Agent 消息。");
                }
                messageId = chunk.messageId;
                role = chunk.role;
                timestamp = chunk.timestamp;
                fingerprint = chunk.fingerprint;
                provider = chunk.provider;
                sessionId = chunk.sessionId;
            } else if (!messageId.equals(chunk.messageId)
                    || !role.equals(chunk.role)
                    || !fingerprint.equals(chunk.fingerprint)
                    || !provider.equals(chunk.provider)
                    || !sessionId.equals(chunk.sessionId)) {
                throw new IllegalStateException("完整消息在分块读取期间发生变化。");
            }

            if (content.length() + chunk.content.length() > maxDocumentUnits) {
                throw new IllegalStateException("完整消息超过手机端 4 MiB 安全上限。");
            }
            content.append(chunk.content);
            if (chunk.complete) {
                if (chunk.nextCursor != null) throw new IllegalStateException("完整消息结束游标无效。");
                return new LoadedMessageDocument(messageId, role, timestamp, fingerprint, content.toString());
            }
            if (chunk.nextCursor == null || chunk.nextCursor <= cursor) {
                throw new IllegalStateException("完整消息分块游标没有前进。");
            }
            cursor = chunk.nextCursor;
            selector = messageId;
            if (!preview) Thread.sleep(150);
        }
        throw new IllegalStateException("完整消息分块数量超过安全上限。");
    }

    private void showHistory(Models.Agent agent) {
        if (!hasProviderHistory(agent)) return;
        clearPendingTerminalScrollSync();
        selectAgent(agent.id, true);
        historyAgent = agent;
        historyEntries.clear();
        historyCursor = null;
        historyQuery = "";
        historySourceBytes = 0;
        historyLastScannedBytes = 0;
        historyLastAddedEntries = 0;
        historyLoading = false;
        historyPageLoaded = false;
        historyHasMore = false;
        historyWindowTrimmed = false;
        historyError = "";
        historyLoadEpoch += 1;
        screen = Screen.HISTORY;
        int token = ++screenGeneration;
        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        LinearLayout page = UiKit.vertical(this);
        page.setBackgroundColor(UiKit.BG);
        LinearLayout toolbar = UiKit.horizontal(this);
        toolbar.setPadding(UiKit.dp(this, 7), 0, UiKit.dp(this, 8), 0);
        toolbar.setBackgroundColor(Color.rgb(11, 17, 26));
        toolbar.addView(toolbarButton("‹", view -> returnFromHistory()),
                new LinearLayout.LayoutParams(UiKit.dp(this, 48), UiKit.dp(this, 48)));
        LinearLayout titles = UiKit.vertical(this);
        titles.addView(UiKit.text(this, agent.name + " · 历史", 16, UiKit.TEXT, Typeface.BOLD));
        TextView subtitle = UiKit.text(this, "独立读取，不会向 CLI 发送按键", 10, UiKit.MUTED, Typeface.NORMAL);
        titles.addView(subtitle, UiKit.margins(-1, -2, 0, 3, 0, 0, this));
        toolbar.addView(titles, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        TextView refresh = toolbarButton("重载", view -> restartHistory(token));
        refresh.setTextSize(12);
        refresh.setTextColor(UiKit.ACCENT);
        toolbar.addView(refresh, new LinearLayout.LayoutParams(UiKit.dp(this, 58), UiKit.dp(this, 44)));
        page.addView(toolbar, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, UiKit.dp(this, 58)));

        historyScroll = new ScrollView(this);
        historyScroll.setFillViewport(true);
        historyScroll.setBackgroundColor(UiKit.BG);
        historyBody = UiKit.vertical(this);
        historyBody.setPadding(UiKit.dp(this, 14), UiKit.dp(this, 14), UiKit.dp(this, 14), UiKit.dp(this, 28));
        historyScroll.addView(historyBody,
                new ScrollView.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        page.addView(historyScroll, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
        replaceContent(page);
        renderHistoryBody(false, false);
        loadHistoryPage(token, false);
    }

    private void returnFromHistory() {
        returnToAgentIntroduction(historyAgent);
    }

    private void returnToAgentIntroduction(Models.Agent candidate) {
        String agentId = candidate == null ? selectedAgentId : candidate.id;
        if (agentId != null && (dashboard == null || dashboard.agent(agentId) != null)) {
            selectAgent(agentId, true);
        } else if (dashboard != null) {
            // An Agent may be removed or its permission revoked while a live or
            // History page is open. In that case there is no introduction page
            // to return to, so fall back safely to the recent-Agent home.
            selectedGroupId = null;
            selectedProjectId = null;
            selectedAgentId = null;
            showAllAgents = false;
        }
        showDashboard();
    }

    private void restartHistory(int token) {
        if (screen != Screen.HISTORY || token != screenGeneration || historyLoading) return;
        historyLoadEpoch += 1;
        historyEntries.clear();
        historyCursor = null;
        historySourceBytes = 0;
        historyLastScannedBytes = 0;
        historyLastAddedEntries = 0;
        historyPageLoaded = false;
        historyHasMore = false;
        historyWindowTrimmed = false;
        historyError = "";
        renderHistoryBody(false, false);
        loadHistoryPage(token, false);
    }

    private void loadHistoryPage(int token, boolean more) {
        if (screen != Screen.HISTORY || token != screenGeneration || historyAgent == null || historyLoading) return;
        if (more && historyPageLoaded && historyCursor == null && !"forward".equals(historyDirection)) return;
        historyLoading = true;
        historyError = "";
        historyRetryMore = more;
        renderHistoryBody(false, false);
        final String agentId = historyAgent.id;
        final Long cursor = more ? historyCursor : null;
        final String direction = historyDirection;
        final String filter = historyFilter;
        final String query = historyQuery;
        final int epoch = historyLoadEpoch;
        if (previewMode) {
            handler.postDelayed(() -> acceptHistoryPage(
                    token,
                    epoch,
                    more,
                    PreviewData.historyPage(agentId, direction, filter, query, cursor)), 180);
            return;
        }
        submitIo(() -> {
            ensureFreshSession();
            return readVisibleHistoryPage(agentId, direction, filter, query, cursor);
        }, page -> acceptHistoryPage(token, epoch, more, page), error -> {
            if (screen != Screen.HISTORY || token != screenGeneration || epoch != historyLoadEpoch) return;
            historyLoading = false;
            historyError = friendlyError(error);
            renderHistoryBody(false, false);
            toast("历史读取失败：" + historyError, Toast.LENGTH_LONG);
        });
    }

    private void acceptHistoryPage(int token, int epoch, boolean more, Models.HistoryPage page) {
        if (screen != Screen.HISTORY || token != screenGeneration || epoch != historyLoadEpoch || historyAgent == null) return;
        if (!historyAgent.id.equals(page.agentId)) return;
        if (!historyDirection.equals(page.direction) || !historyFilter.equals(page.filter)) return;
        if (!historyQuery.equals(page.query == null ? "" : page.query)) return;
        int oldHeight = historyBody == null ? 0 : historyBody.getHeight();
        int oldScrollY = historyScroll == null ? 0 : historyScroll.getScrollY();
        if (!more) historyEntries.clear();
        int addedEntries = 0;
        if (more && "backward".equals(historyDirection)) {
            List<Models.HistoryEntry> additions = new ArrayList<>();
            for (Models.HistoryEntry candidate : page.entries) {
                if (!containsHistoryEntry(candidate.id)) additions.add(candidate);
            }
            historyEntries.addAll(0, additions);
            addedEntries = additions.size();
        } else {
            for (Models.HistoryEntry candidate : page.entries) {
                if (!containsHistoryEntry(candidate.id)) {
                    historyEntries.add(candidate);
                    addedEntries += 1;
                }
            }
        }
        while (historyEntries.size() > 120) {
            if ("backward".equals(historyDirection)) historyEntries.remove(historyEntries.size() - 1);
            else historyEntries.remove(0);
            historyWindowTrimmed = true;
        }
        // In forward mode the cursor also acts as a tail checkpoint. Older
        // Cores return null at the current EOF, but sourceBytes is the exact
        // offset from which to poll after the live provider appends records.
        historyCursor = "forward".equals(historyDirection)
                ? (page.nextCursor != null ? page.nextCursor : page.sourceBytes)
                : (page.hasMore ? page.nextCursor : null);
        historySourceBytes = page.sourceBytes;
        historyLastScannedBytes = page.scannedBytes;
        historyLastAddedEntries = addedEntries;
        historyLoading = false;
        historyPageLoaded = true;
        historyHasMore = page.hasMore;
        historyError = "";
        boolean preserveAnchor = more && "backward".equals(historyDirection);
        boolean scrollBottom = !more && "backward".equals(historyDirection)
                || more && "forward".equals(historyDirection);
        renderHistoryBody(preserveAnchor, scrollBottom, oldHeight, oldScrollY);
        if (more && "forward".equals(historyDirection) && addedEntries == 0 && !page.hasMore) {
            toast(historyQuery.isEmpty()
                    ? "已检查到当前记录末尾，暂时没有新增消息。"
                    : "已搜索到当前记录末尾，没有新增匹配内容。", Toast.LENGTH_SHORT);
        }
    }

    private Models.HistoryPage readVisibleHistoryPage(
            String agentId,
            String direction,
            String filter,
            String query,
            Long initialCursor
    ) throws Exception {
        Long cursor = initialCursor;
        Models.HistoryPage page = null;
        long scannedBytes = 0;
        // Real Codex files can contain more than ten MiB of consecutive tool
        // records. Keep every HTTPS/Core read bounded to 512 KiB, but advance
        // through enough small pages for one tap to reach the next message in
        // ordinary large sessions. The pause stays below the VPS 10 r/s edge
        // limit and leaves the live CLI process untouched.
        for (int pagesRead = 1; pagesRead <= HistoryScanPolicy.MAX_EMPTY_PAGES_PER_ACTION; pagesRead++) {
            page = client.history(session, identity, agentId, direction, filter, query, cursor, 12);
            scannedBytes += page.scannedBytes;
            if (!HistoryScanPolicy.shouldContinue(
                    direction,
                    page.entries.size(),
                    page.hasMore,
                    cursor,
                    page.nextCursor,
                    pagesRead,
                    scannedBytes
            )) break;
            cursor = page.nextCursor;
            Thread.sleep(HistoryScanPolicy.EMPTY_PAGE_DELAY_MILLIS);
        }
        if (page == null) throw new IllegalStateException("历史记录未返回页面。");
        return new Models.HistoryPage(
                page.agentId,
                page.provider,
                page.sessionId,
                page.capturedAt,
                page.sourceBytes,
                scannedBytes,
                page.entries,
                page.direction,
                page.filter,
                page.query,
                page.nextCursor,
                page.nextBefore,
                page.hasMore
        );
    }

    private boolean containsHistoryEntry(String id) {
        for (Models.HistoryEntry entry : historyEntries) if (entry.id.equals(id)) return true;
        return false;
    }

    private void renderHistoryBody(boolean preserveAnchor, boolean scrollBottom) {
        renderHistoryBody(preserveAnchor, scrollBottom,
                historyBody == null ? 0 : historyBody.getHeight(),
                historyScroll == null ? 0 : historyScroll.getScrollY());
    }

    private void renderHistoryBody(boolean preserveAnchor, boolean scrollBottom, int oldHeight, int oldScrollY) {
        if (historyBody == null || historyAgent == null) return;
        historyBody.removeAllViews();
        LinearLayout information = UiKit.vertical(this);
        information.setPadding(UiKit.dp(this, 12), UiKit.dp(this, 11), UiKit.dp(this, 12), UiKit.dp(this, 11));
        information.setBackground(UiKit.background(UiKit.PANEL_ALT, 11, UiKit.BORDER, 1, this));
        information.addView(UiKit.text(this,
                providerDisplayName(historyAgent.cli) + " · " + sessionIdLabel(historyAgent.cli),
                11, UiKit.MUTED, Typeface.BOLD));
        TextView identifier = UiKit.text(this, empty(historyAgent.sessionId, "由电脑端安全解析"), 11, UiKit.TEXT, Typeface.NORMAL);
        identifier.setTextIsSelectable(!historyAgent.sessionId.isBlank());
        identifier.setMaxLines(4);
        information.addView(identifier, UiKit.margins(-1, -2, 0, 6, 0, 0, this));

        information.addView(UiKit.text(this, "加载顺序", 11, UiKit.MUTED, Typeface.BOLD),
                UiKit.margins(-1, -2, 0, 9, 0, 6, this));
        LinearLayout modes = UiKit.horizontal(this);
        TextView newestFirst = historyModeButton("最新 → 更早", "backward".equals(historyDirection));
        newestFirst.setOnClickListener(view -> selectHistoryDirection("backward"));
        modes.addView(newestFirst, new LinearLayout.LayoutParams(0, UiKit.dp(this, 42), 1));
        TextView oldestFirst = historyModeButton("最早 → 更新", "forward".equals(historyDirection));
        oldestFirst.setOnClickListener(view -> selectHistoryDirection("forward"));
        modes.addView(oldestFirst, UiKit.margins(0, 42, 7, 0, 0, 0, this));
        ((LinearLayout.LayoutParams) oldestFirst.getLayoutParams()).weight = 1;
        information.addView(modes, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT));

        CheckBox userOnly = createCheckBox("只显示用户输入的命令", "user".equals(historyFilter));
        userOnly.setEnabled(!historyLoading);
        userOnly.setOnCheckedChangeListener((button, checked) -> selectHistoryFilter(checked ? "user" : "all"));
        information.addView(userOnly, UiKit.margins(-1, -2, 0, 6, 0, 4, this));

        information.addView(UiKit.text(this, "搜索会话内容", 11, UiKit.MUTED, Typeface.BOLD),
                UiKit.margins(-1, -2, 0, 7, 0, 6, this));
        LinearLayout searchRow = UiKit.horizontal(this);
        EditText searchInput = input("输入中文或英文关键词", false);
        searchInput.setSingleLine(true);
        searchInput.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        searchInput.setImeOptions(EditorInfo.IME_ACTION_SEARCH);
        searchInput.setFilters(new InputFilter[]{new InputFilter.LengthFilter(120)});
        searchInput.setText(historyQuery);
        searchInput.setSelection(searchInput.length());
        searchInput.setEnabled(!historyLoading);
        TextView searchButton = UiKit.action(this, "搜索", true);
        searchButton.setTextSize(12);
        searchButton.setEnabled(!historyLoading);
        searchButton.setAlpha(historyLoading ? 0.55f : 1f);
        View.OnClickListener runSearch = view -> applyHistorySearch(searchInput.getText().toString());
        searchButton.setOnClickListener(runSearch);
        searchInput.setOnEditorActionListener((view, actionId, event) -> {
            if (actionId != EditorInfo.IME_ACTION_SEARCH) return false;
            applyHistorySearch(view.getText().toString());
            return true;
        });
        searchRow.addView(searchInput, new LinearLayout.LayoutParams(0, UiKit.dp(this, 46), 1));
        searchRow.addView(searchButton, UiKit.margins(64, 46, 7, 0, 0, 0, this));
        if (!historyQuery.isEmpty()) {
            TextView clearSearch = UiKit.action(this, "清除", false);
            clearSearch.setTextSize(12);
            clearSearch.setEnabled(!historyLoading);
            clearSearch.setAlpha(historyLoading ? 0.55f : 1f);
            clearSearch.setOnClickListener(view -> applyHistorySearch(""));
            searchRow.addView(clearSearch, UiKit.margins(58, 46, 7, 0, 0, 0, this));
        }
        information.addView(searchRow, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT));
        TextView bounded = UiKit.text(this,
                "普通加载和搜索每个请求都最多扫描 512 KiB；一次点击会逐段跨过最多 32 段（合计最多 16 MiB），期间可能需要数秒。不会一次载入整份文件，也不会暂停或操作当前 CLI。",
                11, UiKit.MUTED, Typeface.NORMAL);
        bounded.setLineSpacing(0, 1.15f);
        information.addView(bounded, UiKit.margins(-1, -2, 0, 7, 0, 0, this));
        historyBody.addView(information);

        historyStateView = UiKit.text(this, historyStateText(), 11,
                historyLoading || !historyError.isEmpty() ? UiKit.WARNING : UiKit.MUTED, Typeface.NORMAL);
        historyBody.addView(historyStateView, UiKit.margins(-1, -2, 2, 10, 2, 10, this));

        historyLoadMoreView = null;
        if (!historyError.isEmpty()) addHistoryRetryButton();
        else if (historyPageLoaded && "backward".equals(historyDirection)) addHistoryLoadMoreButton();

        if (historyEntries.isEmpty()) {
            TextView empty = UiKit.text(this,
                    historyLoading
                            ? (historyQuery.isEmpty() ? "正在读取最近的对话记录…" : "正在分段搜索会话记录…")
                            : (historyQuery.isEmpty()
                            ? "这个片段内没有可显示的用户或 Agent 消息。"
                            : "当前已扫描范围内没有找到这个关键词，可继续搜索。"),
                    14, UiKit.MUTED, Typeface.NORMAL);
            empty.setGravity(Gravity.CENTER);
            empty.setPadding(0, UiKit.dp(this, 56), 0, UiKit.dp(this, 56));
            historyBody.addView(empty);
        } else {
            for (Models.HistoryEntry entry : historyEntries) historyBody.addView(historyEntryView(entry));
        }
        if (historyError.isEmpty() && historyPageLoaded && "forward".equals(historyDirection)) addHistoryLoadMoreButton();

        historyBody.post(() -> {
            if (screen != Screen.HISTORY || historyScroll == null || historyBody == null) return;
            if (scrollBottom) {
                historyScroll.fullScroll(View.FOCUS_DOWN);
            } else if (preserveAnchor) {
                int delta = Math.max(0, historyBody.getHeight() - oldHeight);
                historyScroll.scrollTo(0, oldScrollY + delta);
            }
        });
    }

    private TextView historyModeButton(String label, boolean selected) {
        TextView button = UiKit.action(this, label, selected);
        button.setTextSize(12);
        button.setEnabled(!historyLoading);
        button.setAlpha(historyLoading ? 0.55f : 1f);
        return button;
    }

    private void selectHistoryDirection(String direction) {
        if (historyLoading || historyDirection.equals(direction)) return;
        historyDirection = direction;
        restartHistory(screenGeneration);
    }

    private void selectHistoryFilter(String filter) {
        if (historyLoading || historyFilter.equals(filter)) return;
        historyFilter = filter;
        restartHistory(screenGeneration);
    }

    private void applyHistorySearch(String value) {
        if (historyLoading) return;
        String query = value == null ? "" : value.trim();
        if (query.codePointCount(0, query.length()) > 120) {
            toast("搜索关键词最多 120 个字符。", Toast.LENGTH_SHORT);
            return;
        }
        historyQuery = query;
        restartHistory(screenGeneration);
    }

    private void addHistoryLoadMoreButton() {
        boolean backward = "backward".equals(historyDirection);
        boolean enabled = historyCursor != null && !historyLoading;
        String label;
        if (backward) {
            label = historyCursor == null
                    ? "已到当前记录最早处"
                    : historyLastAddedEntries == 0
                    ? (historyQuery.isEmpty() ? "继续扫描更早记录" : "继续搜索更早记录")
                    : (historyQuery.isEmpty() ? "加载更早记录" : "搜索更早记录");
        } else if (!historyHasMore) {
            label = historyQuery.isEmpty() ? "检查新增记录" : "搜索新增记录";
        } else {
            label = historyLastAddedEntries == 0
                    ? (historyQuery.isEmpty() ? "继续扫描更新记录" : "继续搜索更新记录")
                    : (historyQuery.isEmpty() ? "加载更新记录" : "搜索更新记录");
        }
        historyLoadMoreView = UiKit.action(this, label, false);
        historyLoadMoreView.setEnabled(enabled);
        historyLoadMoreView.setAlpha(enabled ? 1f : 0.5f);
        if (enabled) {
            int token = screenGeneration;
            historyLoadMoreView.setOnClickListener(view -> loadHistoryPage(token, true));
        }
        historyBody.addView(historyLoadMoreView, UiKit.margins(-1, -2, 0, 0, 0, 12, this));
    }

    private void addHistoryRetryButton() {
        historyLoadMoreView = UiKit.action(this, "重试本次读取", false);
        int token = screenGeneration;
        historyLoadMoreView.setOnClickListener(view -> loadHistoryPage(token, historyRetryMore));
        historyBody.addView(historyLoadMoreView, UiKit.margins(-1, -2, 0, 0, 0, 12, this));
    }

    private View historyEntryView(Models.HistoryEntry entry) {
        boolean user = "user".equals(entry.role);
        LinearLayout card = UiKit.vertical(this);
        card.setPadding(UiKit.dp(this, 12), UiKit.dp(this, 11), UiKit.dp(this, 12), UiKit.dp(this, 12));
        card.setBackground(UiKit.background(
                user ? Color.rgb(17, 31, 45) : UiKit.PANEL,
                12,
                user ? UiKit.ACCENT : UiKit.BORDER,
                1,
                this));
        String timestamp = entry.timestamp == null ? "时间未知" : formatTime(entry.timestamp);
        LinearLayout header = UiKit.horizontal(this);
        TextView identity = UiKit.text(this,
                (user ? "你" : providerDisplayName(historyAgent.cli)) + " · " + timestamp,
                11, user ? UiKit.ACCENT : UiKit.SUCCESS, Typeface.BOLD);
        header.addView(identity, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        TextView typeset = UiKit.action(this, "排版", false);
        typeset.setTextSize(10);
        typeset.setMinHeight(UiKit.dp(this, 30));
        typeset.setPadding(UiKit.dp(this, 9), UiKit.dp(this, 4), UiKit.dp(this, 9), UiKit.dp(this, 4));
        typeset.setContentDescription("以 Markdown 和 LaTeX 查看这条完整消息");
        typeset.setOnClickListener(view -> openHistoryMessageDocument(entry));
        header.addView(typeset, new LinearLayout.LayoutParams(UiKit.dp(this, 56), UiKit.dp(this, 30)));
        card.addView(header);
        TextView text = UiKit.text(this, entry.text, 14, UiKit.TEXT, Typeface.NORMAL);
        if (!historyQuery.isEmpty()) {
            SpannableString highlighted = new SpannableString(entry.text);
            for (int[] range : HistorySearchPolicy.matchRanges(entry.text, historyQuery)) {
                highlighted.setSpan(
                        new BackgroundColorSpan(Color.rgb(255, 222, 89)),
                        range[0], range[1], Spannable.SPAN_EXCLUSIVE_EXCLUSIVE);
                highlighted.setSpan(
                        new ForegroundColorSpan(Color.rgb(24, 28, 34)),
                        range[0], range[1], Spannable.SPAN_EXCLUSIVE_EXCLUSIVE);
            }
            text.setText(highlighted);
        }
        text.setTextIsSelectable(true);
        text.setLineSpacing(0, 1.18f);
        card.addView(text, UiKit.margins(-1, -2, 0, 8, 0, 0, this));
        if (entry.truncated) {
            card.addView(UiKit.text(this,
                            historyQuery.isEmpty()
                                    ? "此卡片仅显示前 4000 个字符；右上角“排版”会读取完整消息。"
                                    : "此卡片仅显示包含关键词的 4000 字符片段；右上角“排版”会读取完整消息。",
                            10, UiKit.WARNING, Typeface.NORMAL),
                    UiKit.margins(-1, -2, 0, 8, 0, 0, this));
        }
        return cardWithBottomMargin(card);
    }

    private View cardWithBottomMargin(View card) {
        LinearLayout wrapper = UiKit.vertical(this);
        wrapper.addView(card, UiKit.margins(-1, -2, 0, 0, 0, 10, this));
        return wrapper;
    }

    private String historyStateText() {
        String mode = "backward".equals(historyDirection) ? "从最新向前" : "从最开始向后";
        String filter = "user".equals(historyFilter) ? " · 只看用户命令" : " · 用户与 Agent";
        String search = historyQuery.isEmpty() ? "" : " · 搜索“" + historyQuery + "”";
        if (historyLoading) return mode + filter + search + " · 正在分段读取并自动重试…";
        if (!historyError.isEmpty()) return mode + filter + search + " · 读取失败：" + historyError;
        if (!historyPageLoaded) return mode + filter + search + " · 准备读取记录…";
        String text = mode + filter + search + " · 当前显示 " + historyEntries.size() + " 条 · 文件 " + formatBytes(historySourceBytes)
                + " · 本次扫描 " + formatBytes(historyLastScannedBytes);
        if (historyLastAddedEntries == 0 && historyLastScannedBytes > 0) {
            text += historyHasMore
                    ? (historyQuery.isEmpty()
                    ? " · 本次仅跨过工具/内部记录，可继续扫描"
                    : " · 本次扫描未命中，可继续搜索")
                    : (historyQuery.isEmpty()
                    ? " · 已检查到当前文件末尾，没有新增可显示消息"
                    : " · 已搜索到当前文件边界，没有匹配内容");
        }
        if (historyWindowTrimmed) text += " · 为保持流畅仅保留 120 条";
        return text;
    }

    private static String providerDisplayName(String cli) {
        if ("codex".equals(cli)) return "Codex";
        if ("claude".equals(cli)) return "Claude";
        if ("gemini".equals(cli)) return "Gemini";
        if ("antigravity".equals(cli)) return "Antigravity";
        return "Agent";
    }

    private static String formatBytes(long bytes) {
        if (bytes < 1024) return bytes + " B";
        if (bytes < 1024L * 1024L) return String.format(Locale.ROOT, "%.1f KiB", bytes / 1024d);
        if (bytes < 1024L * 1024L * 1024L) return String.format(Locale.ROOT, "%.1f MiB", bytes / (1024d * 1024d));
        return String.format(Locale.ROOT, "%.1f GiB", bytes / (1024d * 1024d * 1024d));
    }

    private void confirmInterrupt(int token) {
        if (terminalAgent == null || terminalAgent.task == null) return;
        new AlertDialog.Builder(this)
                .setTitle("中断当前任务？")
                .setMessage("Agent Console 会向当前任务已验证的 CLI 终端发送 Ctrl+C。")
                .setNegativeButton("取消", null)
                .setPositiveButton("中断", (ignored, which) -> interruptTask(token))
                .show();
    }

    private void interruptTask(int token) {
        if (terminalAgent == null || terminalAgent.task == null || previewMode) {
            if (previewMode) toast("预览模式不会中断真实任务。");
            return;
        }
        Models.Task task = terminalAgent.task;
        submitIo(() -> {
            ensureFreshSession();
            client.interrupt(session, identity, task.id, task.version);
            return client.dashboard(session, identity);
        }, updated -> {
            if (screen != Screen.TERMINAL || token != screenGeneration) return;
            dashboard = updated;
            Models.Agent refreshed = dashboard.agent(terminalAgent.id);
            if (refreshed != null) {
                terminalAgent = refreshed;
                if (refreshed.task != null) updateLatestReplyAction(refreshed.task.status, refreshed.task.version);
            }
            toast("已发送中断信号");
        }, error -> {
            if (screen == Screen.TERMINAL && token == screenGeneration) toast(friendlyError(error));
        });
    }

    private void refreshTerminalAgent(int token) {
        if (previewMode || session == null) return;
        submitIo(() -> {
            ensureFreshSession();
            return client.dashboard(session, identity);
        }, updated -> {
            if (screen != Screen.TERMINAL || token != screenGeneration || terminalAgent == null) return;
            dashboard = updated;
            Models.Agent refreshed = dashboard.agent(terminalAgent.id);
            if (refreshed != null) {
                terminalAgent = refreshed;
                if (refreshed.task != null) updateLatestReplyAction(refreshed.task.status, refreshed.task.version);
            }
        }, ignored -> {});
    }

    private void scheduleDashboardRefresh(int token) {
        if (!activityVisible) return;
        int scheduledVisibilityGeneration = visibilityGeneration;
        handler.postDelayed(() -> {
            if (!isVisiblePollingCurrent(scheduledVisibilityGeneration)
                    || screen != Screen.DASHBOARD
                    || token != screenGeneration) return;
            if (previewMode) {
                dashboard = PreviewData.dashboard();
                renderDashboardBody();
                scheduleDashboardRefresh(token);
                return;
            }
            refreshDashboard(token, true);
        }, 8000);
    }

    private void refreshDashboardNow() {
        if (screen != Screen.DASHBOARD) return;
        if (previewMode) {
            dashboard = PreviewData.dashboard();
            renderDashboardBody();
            toast("预览数据已刷新");
            return;
        }
        refreshDashboard(screenGeneration, false);
    }

    private void refreshDashboard(int token, boolean reschedule) {
        if (!activityVisible) return;
        int scheduledVisibilityGeneration = visibilityGeneration;
        if (dashboardRefreshInFlight) {
            if (reschedule) scheduleDashboardRefresh(token);
            return;
        }
        dashboardRefreshInFlight = true;
        submitIo(() -> {
            ensureFreshSession();
            return client.dashboard(session, identity);
        }, updated -> {
            dashboardRefreshInFlight = false;
            if (!isVisiblePollingCurrent(scheduledVisibilityGeneration)
                    || screen != Screen.DASHBOARD
                    || token != screenGeneration) return;
            dashboardRefreshFailures = 0;
            updateDashboardConnectionIndicator();
            dashboard = updated;
            chooseInitialSelection();
            renderDashboardBody();
            if (reschedule) scheduleDashboardRefresh(token);
            else toast("工作站状态已刷新");
        }, error -> {
            dashboardRefreshInFlight = false;
            if (!isVisiblePollingCurrent(scheduledVisibilityGeneration)
                    || screen != Screen.DASHBOARD
                    || token != screenGeneration) return;
            if (reschedule) {
                dashboardRefreshFailures++;
                updateDashboardConnectionIndicator();
                Log.w("AgentConsoleMobile", "Background dashboard refresh failed; retrying", error);
                scheduleDashboardRefresh(token);
            } else {
                toast("刷新失败：" + friendlyError(error));
            }
        });
    }

    private void updateTerminalFrameContent(String content) {
        ScrollView scroll = terminalVerticalScroll;
        TextView frame = terminalFrameView;
        if (scroll == null || frame == null) return;
        TerminalScrollPolicy.FrameUpdate update = TerminalScrollPolicy.frameUpdate(
                terminalSelectionActive,
                frame.hasSelection(),
                frame.getText().toString(),
                content
        );
        if (update == TerminalScrollPolicy.FrameUpdate.DEFER) {
            terminalPendingFrameContent = content;
            terminalFollowBottom = false;
            return;
        }
        if (update == TerminalScrollPolicy.FrameUpdate.IGNORE) return;
        int oldScrollY = scroll.getScrollY();
        boolean followBottom = !terminalFrameLoaded || terminalFollowBottom;
        terminalFrameLoaded = true;
        terminalPendingFrameContent = null;
        terminalApplyingFrame = true;
        frame.setText(content);
        synchronizeTerminalScrollAfterLayout(scroll, frame, followBottom, oldScrollY);
    }

    private ActionMode.Callback terminalSelectionCallback() {
        return new ActionMode.Callback() {
            @Override
            public boolean onCreateActionMode(ActionMode mode, Menu menu) {
                terminalSelectionActive = true;
                terminalFollowBottom = false;
                return true;
            }

            @Override
            public boolean onPrepareActionMode(ActionMode mode, Menu menu) {
                return false;
            }

            @Override
            public boolean onActionItemClicked(ActionMode mode, MenuItem item) {
                // Returning false leaves Android's standard Copy/Share actions intact.
                return false;
            }

            @Override
            public void onDestroyActionMode(ActionMode mode) {
                terminalSelectionActive = false;
                TextView frame = terminalFrameView;
                String pending = terminalPendingFrameContent;
                terminalPendingFrameContent = null;
                if (frame != null) {
                    CharSequence current = frame.getText();
                    if (current instanceof Spannable) Selection.removeSelection((Spannable) current);
                    if (pending != null) frame.post(() -> updateTerminalFrameContent(pending));
                }
            }
        };
    }

    private ActionMode.Callback multilineTerminalSelectionCallback() {
        return new ActionMode.Callback() {
            @Override
            public boolean onCreateActionMode(ActionMode mode, Menu menu) {
                multilineTerminalSelectionActive = true;
                edgeBackGesture.cancel();
                return true;
            }

            @Override
            public boolean onPrepareActionMode(ActionMode mode, Menu menu) {
                return false;
            }

            @Override
            public boolean onActionItemClicked(ActionMode mode, MenuItem item) {
                // Preserve Android's native Cut, Copy, Paste, Select All, and Share actions.
                return false;
            }

            @Override
            public void onDestroyActionMode(ActionMode mode) {
                multilineTerminalSelectionActive = false;
            }
        };
    }

    private void synchronizeTerminalScrollAfterLayout(
            ScrollView scroll,
            TextView frame,
            boolean followBottom,
            int oldScrollY
    ) {
        clearPendingTerminalScrollSync();
        terminalApplyingFrame = true;
        ViewTreeObserver observer = scroll.getViewTreeObserver();
        if (!observer.isAlive()) {
            terminalApplyingFrame = false;
            return;
        }
        terminalScrollSyncOwner = scroll;
        terminalScrollSyncListener = new ViewTreeObserver.OnPreDrawListener() {
            @Override
            public boolean onPreDraw() {
                if (observer.isAlive()) observer.removeOnPreDrawListener(this);
                if (terminalScrollSyncListener == this) {
                    terminalScrollSyncListener = null;
                    terminalScrollSyncOwner = null;
                }
                if (screen != Screen.TERMINAL || terminalVerticalScroll != scroll) return true;
                View currentChild = scroll.getChildAt(0);
                int currentContentHeight = currentChild == null ? 0 : currentChild.getHeight();
                int target = TerminalScrollPolicy.targetScrollY(
                        followBottom,
                        oldScrollY,
                        scroll.getHeight(),
                        currentContentHeight
                );
                scroll.scrollTo(0, target);
                terminalFollowBottom = followBottom;
                scroll.post(() -> {
                    if (screen == Screen.TERMINAL && terminalVerticalScroll == scroll) {
                        terminalApplyingFrame = false;
                    }
                });
                return true;
            }
        };
        observer.addOnPreDrawListener(terminalScrollSyncListener);
        frame.requestLayout();
        scroll.postInvalidateOnAnimation();
    }

    private void clearPendingTerminalScrollSync() {
        View owner = terminalScrollSyncOwner;
        ViewTreeObserver.OnPreDrawListener listener = terminalScrollSyncListener;
        terminalScrollSyncOwner = null;
        terminalScrollSyncListener = null;
        terminalApplyingFrame = false;
        if (owner == null || listener == null) return;
        ViewTreeObserver observer = owner.getViewTreeObserver();
        if (observer.isAlive()) observer.removeOnPreDrawListener(listener);
    }

    private static int agentStatusColor(String value) {
        switch (value) {
            case "working": return UiKit.SUCCESS;
            case "needs_attention": return UiKit.WARNING;
            case "problem": return UiKit.DANGER;
            case "completed": return UiKit.ACCENT;
            default: return UiKit.MUTED;
        }
    }

    private static String agentStatusLabel(String value) {
        switch (value) {
            case "working": return "● 运行中";
            case "needs_attention": return "● 需处理";
            case "problem": return "● 异常";
            case "completed": return "● 已完成";
            default: return "● 离线";
        }
    }

    private void updateDashboardConnectionIndicator() {
        if (dashboardConnectionView == null) return;
        if (previewMode) {
            dashboardConnectionView.setText("● 预览数据");
            dashboardConnectionView.setTextColor(UiKit.SUCCESS);
        } else if (dashboardRefreshFailures >= 3) {
            dashboardConnectionView.setText("● 网络有波动，后台重试中");
            dashboardConnectionView.setTextColor(UiKit.WARNING);
        } else {
            dashboardConnectionView.setText("● 远程已连接");
            dashboardConnectionView.setTextColor(UiKit.SUCCESS);
        }
    }

    private View loadingView(String label) {
        LinearLayout content = UiKit.vertical(this);
        content.setGravity(Gravity.CENTER);
        content.setBackgroundColor(UiKit.BG);
        ProgressBar progress = new ProgressBar(this);
        content.addView(progress, UiKit.margins(52, 52, 0, 0, 0, 16, this));
        TextView text = UiKit.text(this, label, 14, UiKit.MUTED, Typeface.NORMAL);
        text.setGravity(Gravity.CENTER);
        content.addView(text);
        return content;
    }

    private void showConnectionError(Throwable error) {
        screen = Screen.LOADING;
        screenGeneration++;
        LinearLayout content = UiKit.vertical(this);
        content.setGravity(Gravity.CENTER_HORIZONTAL);
        content.setPadding(UiKit.dp(this, 26), UiKit.dp(this, 72), UiKit.dp(this, 26), UiKit.dp(this, 28));
        content.setBackgroundColor(UiKit.BG);
        TextView icon = UiKit.text(this, "!", 34, UiKit.WARNING, Typeface.BOLD);
        icon.setGravity(Gravity.CENTER);
        content.addView(icon, UiKit.margins(64, 64, 0, 0, 0, 20, this));
        TextView title = UiKit.text(this, "暂时无法连接工作站", 23, UiKit.TEXT, Typeface.BOLD);
        title.setGravity(Gravity.CENTER);
        content.addView(title);
        TextView detail = UiKit.text(this, friendlyError(error), 14, UiKit.MUTED, Typeface.NORMAL);
        detail.setGravity(Gravity.CENTER);
        detail.setLineSpacing(0, 1.25f);
        content.addView(detail, UiKit.margins(-1, -2, 0, 12, 0, 28, this));
        TextView retry = UiKit.action(this, "重新连接", true);
        retry.setOnClickListener(view -> loadDashboard(true));
        content.addView(retry, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        TextView reset = UiKit.action(this, "重新配对", false);
        reset.setOnClickListener(view -> {
            clearStoredMobileSession();
            session = null;
            showOnboarding(null);
        });
        content.addView(reset, UiKit.margins(-1, -2, 0, 12, 0, 0, this));
        replaceContent(content);
    }

    private void showFatal(String titleText, String detailText) {
        screen = Screen.LOADING;
        LinearLayout content = UiKit.vertical(this);
        content.setGravity(Gravity.CENTER);
        content.setPadding(UiKit.dp(this, 30), UiKit.dp(this, 30), UiKit.dp(this, 30), UiKit.dp(this, 30));
        content.setBackgroundColor(UiKit.BG);
        TextView title = UiKit.text(this, titleText, 22, UiKit.DANGER, Typeface.BOLD);
        title.setGravity(Gravity.CENTER);
        content.addView(title);
        TextView detail = UiKit.text(this, detailText, 14, UiKit.MUTED, Typeface.NORMAL);
        detail.setGravity(Gravity.CENTER);
        content.addView(detail, UiKit.margins(-1, -2, 0, 14, 0, 0, this));
        replaceContent(content);
    }

    private TextView toolbarButton(String value, View.OnClickListener listener) {
        TextView button = UiKit.text(this, value, 23, UiKit.TEXT, Typeface.NORMAL);
        button.setGravity(Gravity.CENTER);
        button.setClickable(true);
        button.setFocusable(true);
        button.setOnClickListener(listener);
        return button;
    }

    private EditText input(String hint, boolean password) {
        EditText input = new EditText(this);
        input.setTextSize(15);
        input.setTextColor(UiKit.TEXT);
        input.setHintTextColor(UiKit.MUTED);
        input.setHint(hint);
        input.setPadding(UiKit.dp(this, 13), UiKit.dp(this, 12), UiKit.dp(this, 13), UiKit.dp(this, 12));
        input.setBackground(UiKit.background(UiKit.PANEL_ALT, 11, UiKit.BORDER, 1, this));
        if (password) {
            input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
            input.setTransformationMethod(PasswordTransformationMethod.getInstance());
        }
        return input;
    }

    private PairingPayload pairingFromIntent(Intent intent) {
        if (intent == null || intent.getData() == null || !"agent-console".equals(intent.getData().getScheme())) return null;
        try {
            return PairingPayload.parse(intent.getDataString());
        } catch (IllegalArgumentException error) {
            handler.post(() -> showOnboarding(error.getMessage()));
            return null;
        }
    }

    private SessionConfig ensureFreshSession() throws Exception {
        session = SessionRefreshCoordinator.ensureFresh(sessionStore, session, client);
        return session;
    }

    private <T> void submitIo(IoOperation<T> operation, java.util.function.Consumer<T> success, java.util.function.Consumer<Throwable> failure) {
        io.execute(() -> {
            try {
                T result = operation.run();
                handler.post(() -> success.accept(result));
            } catch (Throwable error) {
                handler.post(() -> failure.accept(error));
            }
        });
    }

    private void setBusy(TextView button, boolean busy, String text) {
        button.setEnabled(!busy);
        button.setAlpha(busy ? 0.6f : 1f);
        button.setText(text);
    }

    private void captureNotificationTarget(Intent intent) {
        if (intent == null) return;
        String agentId = intent.getStringExtra(AgentReplyNotifications.EXTRA_OPEN_AGENT_ID);
        if (agentId == null || agentId.isBlank()) return;
        pendingNotificationAgentId = agentId;
        pendingNotificationOpenTerminal = intent.getBooleanExtra(
                AgentReplyNotifications.EXTRA_OPEN_AGENT_TERMINAL,
                false
        );
        // Consume the one-shot navigation request. Activity recreation keeps
        // the current in-app screen instead of unexpectedly reopening it.
        intent.removeExtra(AgentReplyNotifications.EXTRA_OPEN_AGENT_ID);
        intent.removeExtra(AgentReplyNotifications.EXTRA_OPEN_AGENT_TERMINAL);
    }

    /** Returns true when navigation already replaced the Dashboard page. */
    private boolean applyPendingNotificationTarget() {
        String agentId = pendingNotificationAgentId;
        if (agentId == null || dashboard == null) return false;
        Models.Agent agent = dashboard.agent(agentId);
        if (agent == null) return false;
        boolean openTerminal = pendingNotificationOpenTerminal;
        selectAgent(agentId, true);
        pendingNotificationAgentId = null;
        pendingNotificationOpenTerminal = false;
        if (openTerminal
                && agent.task != null
                && agent.task.active
                && agent.capabilities.terminal) {
            showTerminal(agent);
            return true;
        }
        return false;
    }

    private boolean hasNotificationPermission() {
        return Build.VERSION.SDK_INT < 33
                || ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                == PackageManager.PERMISSION_GRANTED;
    }

    private boolean replyReminderReady() {
        return !previewMode
                && replyMonitorStore != null
                && replyMonitorStore.enabled()
                && hasNotificationPermission()
                && AgentReplyNotifications.notificationsEnabled(this);
    }

    private void startReplyMonitor(boolean requestPermission) {
        if (previewMode || session == null || replyMonitorStore == null) return;
        AgentReplyNotifications.ensureChannels(this);
        if (!replyMonitorStore.enabled()) {
            AgentReplyMonitorService.stop(this);
            return;
        }
        if (hasNotificationPermission() && AgentReplyNotifications.notificationsEnabled(this)) {
            try {
                AgentReplyMonitorService.start(this);
                if (requestPermission) maybeOfferBackgroundAchievementPopup();
            } catch (RuntimeException error) {
                Log.w("AgentConsoleMobile", "Could not start reply monitor", error);
                if (requestPermission) toast("后台回复监听暂时无法启动，请点击顶部铃铛检查设置。", Toast.LENGTH_LONG);
            }
            return;
        }
        AgentReplyMonitorService.stop(this);
        if (requestPermission && Build.VERSION.SDK_INT >= 33 && !replyMonitorStore.permissionPrompted()) {
            replyMonitorStore.markPermissionPrompted();
            notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS);
        }
    }

    private void showReplyReminderSettings() {
        if (previewMode) {
            toast("真实连接后可开启 Agent 回复提醒。");
            return;
        }
        boolean enabled = replyMonitorStore.enabled();
        boolean allowed = hasNotificationPermission() && AgentReplyNotifications.notificationsEnabled(this);
        boolean overlay = ReplyAchievementOverlay.canDrawOverOtherApps(this);
        String state = enabled && allowed
                ? "回复提醒已开启。系统只播放铃声并保留通知栏记录，不再弹出横幅；Agent Console 在前台时显示左上角成就框。\n\n后台左上角成就框："
                    + (overlay ? "已开启" : "未开启")
                : "回复提醒当前未完全开启。开启后系统会播放铃声但不弹横幅；前台使用左上角成就框，后台成就框需要单独的悬浮权限。";
        String[] actions = new String[] {
                enabled && allowed ? "关闭 Agent 回复提醒" : "开启 Agent 回复提醒",
                overlay ? "左上角成就框权限：已开启（查看设置）" : "开启后台左上角成就框",
                "系统通知与铃声设置"
        };
        new AlertDialog.Builder(this)
                .setTitle("Agent 回复提醒")
                .setMessage(state)
                .setItems(actions, (ignored, which) -> {
                    if (which == 0) toggleReplyReminder(enabled, allowed);
                    else if (which == 1) explainBackgroundAchievementPermission();
                    else openSystemNotificationSettings();
                })
                .setNegativeButton("取消", null)
                .show();
    }

    private void toggleReplyReminder(boolean enabled, boolean allowed) {
        if (enabled && allowed) {
            replyMonitorStore.setEnabled(false);
            AgentReplyMonitorService.stop(this);
            toast("Agent 回复提醒已关闭");
            showDashboard();
            return;
        }
        replyMonitorStore.setEnabled(true);
        if (hasNotificationPermission() && AgentReplyNotifications.notificationsEnabled(this)) {
            startReplyMonitor(false);
            toast("Agent 回复提醒已开启");
            showDashboard();
        } else if (Build.VERSION.SDK_INT >= 33 && !replyMonitorStore.permissionPrompted()) {
            replyMonitorStore.markPermissionPrompted();
            notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS);
        } else {
            openSystemNotificationSettings();
        }
    }

    private void openSystemNotificationSettings() {
        try {
            startActivity(AgentReplyNotifications.notificationSettingsIntent(this));
        } catch (RuntimeException error) {
            toast("请在系统设置中允许 Agent Console 通知。", Toast.LENGTH_LONG);
        }
    }

    private void maybeOfferBackgroundAchievementPopup() {
        if (previewMode || replyMonitorStore == null || !replyMonitorStore.enabled()
                || ReplyAchievementOverlay.canDrawOverOtherApps(this)
                || replyMonitorStore.overlayPrompted()) return;
        replyMonitorStore.markOverlayPrompted();
        explainBackgroundAchievementPermission();
    }

    private void explainBackgroundAchievementPermission() {
        boolean alreadyAllowed = ReplyAchievementOverlay.canDrawOverOtherApps(this);
        new AlertDialog.Builder(this)
                .setTitle("后台左上角成就框")
                .setMessage((alreadyAllowed ? "后台左上角成就框当前已获得授权。" : "Agent Console 在前台时不需要额外权限。若希望切换到其他 App 后仍在左上角显示约 4 秒的小方框，需要开启系统的“显示在其他应用上层”。")
                        + "\n\n点击方框会直接打开对应 Agent 的实时终端；它不会接收键盘焦点，也不会在未点击时自动切换 App。即使不授权，后台铃声和通知栏记录仍然有效。")
                .setPositiveButton(alreadyAllowed ? "查看系统设置" : "前往开启", (ignored, which) -> openOverlaySettings())
                .setNegativeButton(alreadyAllowed ? "取消" : "暂不开启", null)
                .show();
    }

    private void openOverlaySettings() {
        try {
            awaitingOverlaySettings = true;
            startActivity(ReplyAchievementOverlay.settingsIntent(this));
            toast("请找到 Agent Console，并开启“显示在其他应用上层”。", Toast.LENGTH_LONG);
        } catch (RuntimeException error) {
            awaitingOverlaySettings = false;
            toast("这台手机无法打开悬浮权限设置；前台成就框仍可使用。", Toast.LENGTH_LONG);
        }
    }

    private void clearStoredMobileSession() {
        AgentReplyMonitorService.stop(this);
        sessionStore.clear();
        recentAgentStore.clear();
        replyMonitorStore.clearSessionState();
    }

    private void toast(String text) {
        Toast.makeText(this, text, Toast.LENGTH_SHORT).show();
    }

    private void toast(String text, int duration) {
        Toast.makeText(this, text, duration).show();
    }

    private static String friendlyError(Throwable error) {
        if (error instanceof AgentConsoleClient.ApiException && error.getMessage() != null) {
            String message = error.getMessage();
            if (message.contains("not found in the selected provider")) return "在所选厂商的本地历史中找不到该 UUID。";
            if (message.contains("already managed by another Agent")) return "该会话已经由另一个 Agent 管理。";
            if (message.contains("does not use Antigravity conversation IDs")) return "Gemini CLI 不使用 Antigravity 会话 UUID。";
            return message;
        }
        if (error instanceof AgentConsoleClient.ClientException && error.getMessage() != null) return error.getMessage();
        if (error instanceof UnknownHostException) return "无法解析远程域名，请检查手机网络或 VPS DNS。";
        if (error instanceof SocketTimeoutException) return "连接超时，请检查 VPS 转发与 Mint 上的 Gateway/tunnel 服务。";
        if (error instanceof IllegalArgumentException && error.getMessage() != null && error.getMessage().endsWith("。")) return error.getMessage();
        String kind = error == null ? "UNKNOWN" : error.getClass().getSimpleName().replaceAll("[^A-Za-z0-9]", "");
        if (kind.isEmpty()) kind = "UNKNOWN";
        return "手机客户端发生未分类异常（诊断码 CLIENT-" + kind.toUpperCase(Locale.ROOT) + "）。";
    }

    private static String compactStatusError(Throwable error) {
        String value = friendlyError(error).replaceAll("\\s+", " ").trim();
        return value.length() <= 56 ? value : value.substring(0, 55) + "…";
    }

    private static String formatTime(String iso) {
        try {
            return SHORT_TIME.format(Instant.parse(iso));
        } catch (Exception ignored) {
            return "未知";
        }
    }

    private static String formatSas(String value) {
        return value != null && value.length() == 6 ? value.substring(0, 3) + "  " + value.substring(3) : value;
    }

    private static String empty(String value, String fallback) {
        return value == null || value.isBlank() ? fallback : value;
    }

    private static String taskAdapter(String value) {
        if ("tmux-compatibility".equals(value)) return "tmux 实时会话";
        if ("codex-structured".equals(value)) return "Codex 结构化任务";
        return "只读进程监控";
    }

    private static boolean directTerminal(Models.Agent agent) {
        return agent.task != null
                && agent.task.active
                && "process-monitor".equals(agent.task.adapter)
                && agent.capabilities.terminal;
    }

    private static String providerSymbol(String kind) {
        if ("codex".equals(kind)) return "◎";
        if ("claude".equals(kind)) return "A";
        if ("antigravity".equals(kind)) return "✦";
        return "●";
    }
}
