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
import android.text.InputType;
import android.text.Selection;
import android.text.Spannable;
import android.util.Log;
import android.text.method.PasswordTransformationMethod;
import android.view.Gravity;
import android.view.ActionMode;
import android.view.Menu;
import android.view.MenuItem;
import android.view.View;
import android.view.ViewGroup;
import android.view.ViewTreeObserver;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.HorizontalScrollView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.Space;
import android.widget.TextView;
import android.widget.Toast;

import androidx.activity.ComponentActivity;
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

import com.agentconsole.mobile.data.Models;
import com.agentconsole.mobile.data.PreviewData;
import com.agentconsole.mobile.data.SessionConfig;
import com.agentconsole.mobile.network.AgentConsoleClient;
import com.agentconsole.mobile.pairing.PairingPayload;
import com.agentconsole.mobile.security.DeviceIdentity;
import com.agentconsole.mobile.security.SecureSessionStore;
import com.agentconsole.mobile.ui.TerminalScrollPolicy;
import com.agentconsole.mobile.ui.StableTerminalScrollView;
import com.agentconsole.mobile.ui.UiKit;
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
    private enum Screen { ONBOARDING, PAIRING, DASHBOARD, TERMINAL, HISTORY, LOADING }

    @FunctionalInterface
    private interface IoOperation<T> { T run() throws Exception; }

    private static final DateTimeFormatter SHORT_TIME = DateTimeFormatter.ofPattern("MM-dd HH:mm", Locale.SIMPLIFIED_CHINESE)
            .withZone(ZoneId.systemDefault());

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final ExecutorService cameraIo = Executors.newSingleThreadExecutor();
    private final AtomicBoolean scannerFrameInFlight = new AtomicBoolean(false);
    private final AtomicBoolean scannerResultDelivered = new AtomicBoolean(false);
    private final AgentConsoleClient client = new AgentConsoleClient();

    private FrameLayout root;
    private SecureSessionStore sessionStore;
    private DeviceIdentity identity;
    private SessionConfig session;
    private Models.Dashboard dashboard;
    private Models.Agent terminalAgent;
    private Screen screen = Screen.LOADING;
    private int screenGeneration = 0;
    private boolean previewMode;
    private boolean dashboardRefreshInFlight;
    private int dashboardRefreshFailures;
    private String selectedGroupId;
    private String selectedProjectId;
    private String selectedAgentId;
    private LinearLayout dashboardBody;
    private ScrollView dashboardScroll;
    private TextView dashboardConnectionView;
    private TextView terminalFrameView;
    private TextView terminalStateView;
    private ScrollView terminalVerticalScroll;
    private boolean terminalFrameLoaded;
    private boolean terminalFollowBottom;
    private boolean terminalApplyingFrame;
    private boolean terminalSelectionActive;
    private String terminalPendingFrameContent;
    private View terminalScrollSyncOwner;
    private ViewTreeObserver.OnPreDrawListener terminalScrollSyncListener;
    private EditText terminalInput;
    private String previewTerminalSuffix = "";
    private Models.Agent historyAgent;
    private boolean historyReturnsToTerminal;
    private ScrollView historyScroll;
    private LinearLayout historyBody;
    private TextView historyStateView;
    private TextView historyLoadOlderView;
    private final List<Models.HistoryEntry> historyEntries = new ArrayList<>();
    private Long historyBefore;
    private long historySourceBytes;
    private long historyLastScannedBytes;
    private boolean historyLoading;
    private boolean historyPageLoaded;
    private boolean historyWindowTrimmed;
    private ActivityResultLauncher<String> cameraPermissionLauncher;
    private Dialog scannerDialog;
    private ProcessCameraProvider scannerCameraProvider;
    private BarcodeScanner scannerBarcodeClient;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        cameraPermissionLauncher = registerForActivityResult(
                new ActivityResultContracts.RequestPermission(),
                granted -> {
                    if (granted && screen == Screen.ONBOARDING) showQrScanner();
                    else if (!granted) toast("未获得相机权限，请改用粘贴配对内容。");
                }
        );
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (screen == Screen.TERMINAL) {
                    showDashboard();
                } else if (screen == Screen.HISTORY) {
                    returnFromHistory();
                } else if (screen == Screen.PAIRING) {
                    showOnboarding(null);
                } else {
                    setEnabled(false);
                    getOnBackPressedDispatcher().onBackPressed();
                }
            }
        });
        configureWindow();
        root = new FrameLayout(this);
        root.setBackgroundColor(UiKit.BG);
        setContentView(root);
        applySystemInsets();
        sessionStore = new SecureSessionStore(this);
        // The UI fixture is deliberately unavailable in the non-debuggable APK.
        // This prevents another app from launching a real installation into a
        // convincing sample dashboard through the exported pairing activity.
        previewMode = (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0
                && getIntent().getBooleanExtra("preview", false);
        if (previewMode) {
            dashboard = PreviewData.dashboard();
            selectedProjectId = "project-console";
            showDashboard();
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

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        PairingPayload pairing = pairingFromIntent(intent);
        if (pairing != null) showPairLogin(pairing);
    }

    @Override
    protected void onDestroy() {
        screenGeneration++;
        handler.removeCallbacksAndMessages(null);
        clearPendingTerminalScrollSync();
        dismissQrScanner();
        cameraIo.shutdownNow();
        io.shutdownNow();
        super.onDestroy();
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
        if (Build.VERSION.SDK_INT < 30) return;
        root.setOnApplyWindowInsetsListener((view, insets) -> {
            android.graphics.Insets bars = insets.getInsets(
                    WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout()
            );
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            return insets;
        });
    }

    private void replaceContent(View view) {
        clearPendingTerminalScrollSync();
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
            SessionConfig fresh = client.ensureFresh(session);
            if (fresh != session) {
                sessionStore.save(fresh);
                session = fresh;
            }
            return client.dashboard(session, identity);
        }, value -> {
            if (token != screenGeneration) return;
            dashboardRefreshFailures = 0;
            dashboard = value;
            chooseInitialSelection();
            showDashboard();
        }, error -> {
            if (token != screenGeneration) return;
            if (error instanceof AgentConsoleClient.ApiException
                    && ("SESSION_EXPIRED".equals(((AgentConsoleClient.ApiException) error).code)
                    || ((AgentConsoleClient.ApiException) error).status == 401)) {
                sessionStore.clear();
                session = null;
                showOnboarding("登录已过期，请重新配对。");
            } else {
                showConnectionError(error);
            }
        });
    }

    private void chooseInitialSelection() {
        if (dashboard == null) return;
        if (selectedAgentId != null && dashboard.agent(selectedAgentId) != null) return;
        if (selectedProjectId != null && dashboard.project(selectedProjectId) != null) return;
        selectedGroupId = null;
        selectedAgentId = null;
        selectedProjectId = dashboard.projects.isEmpty() ? null : dashboard.projects.get(0).id;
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
        toolbar.addView(toolbarButton("☰", view -> showDrawer()), new LinearLayout.LayoutParams(UiKit.dp(this, 48), UiKit.dp(this, 48)));
        LinearLayout titleBox = UiKit.vertical(this);
        TextView title = UiKit.text(this, "Agent Console", 17, UiKit.TEXT, Typeface.BOLD);
        dashboardConnectionView = UiKit.text(this, previewMode ? "● 预览数据" : "● 远程已连接", 11, UiKit.SUCCESS, Typeface.NORMAL);
        titleBox.addView(title);
        titleBox.addView(dashboardConnectionView, UiKit.margins(-1, -2, 0, 3, 0, 0, this));
        updateDashboardConnectionIndicator();
        toolbar.addView(titleBox, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        toolbar.addView(toolbarButton("↻", view -> refreshDashboardNow()), new LinearLayout.LayoutParams(UiKit.dp(this, 48), UiKit.dp(this, 48)));
        return toolbar;
    }

    private void renderDashboardBody() {
        if (dashboardBody == null || dashboard == null) return;
        int scrollY = dashboardScroll == null ? 0 : dashboardScroll.getScrollY();
        dashboardBody.removeAllViews();
        List<Models.Agent> agents = selectedAgents();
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
        } else {
            for (Models.Agent agent : agents) {
                dashboardBody.addView(agentCard(agent), UiKit.margins(-1, -2, 0, 0, 0, 14, this));
            }
        }
        if (dashboardScroll != null) dashboardScroll.post(() -> dashboardScroll.scrollTo(0, scrollY));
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
        } else {
            result.addAll(dashboard.agents);
            result.sort(Comparator.comparing(agent -> agent.name));
        }
        return result;
    }

    private String selectionHeading() {
        if (selectedAgentId != null && dashboard.agent(selectedAgentId) != null) return dashboard.agent(selectedAgentId).name;
        if (selectedProjectId != null && dashboard.project(selectedProjectId) != null) return dashboard.project(selectedProjectId).name;
        if (selectedGroupId != null && dashboard.group(selectedGroupId) != null) return dashboard.group(selectedGroupId).name;
        return "全部 Agent";
    }

    private View agentCard(Models.Agent agent) {
        Models.Project project = dashboard.project(agent.projectId);
        int projectColor = UiKit.safeColor(project == null ? agent.color : project.color, UiKit.ACCENT);
        LinearLayout card = UiKit.vertical(this);
        card.setPadding(UiKit.dp(this, 16), UiKit.dp(this, 16), UiKit.dp(this, 16), UiKit.dp(this, 16));
        card.setBackground(UiKit.background(UiKit.PANEL, 18, projectColor, 1, this));

        LinearLayout top = UiKit.horizontal(this);
        top.addView(providerBadge(agent.kind), UiKit.margins(46, 46, 0, 0, 12, 0, this));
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
        meta.addView(UiKit.text(this, "PID  " + (agent.pid == null ? "未识别" : agent.pid), 12, UiKit.MUTED, Typeface.NORMAL), UiKit.margins(-1, -2, 0, 7, 0, 0, this));
        TextView cwd = UiKit.text(this, "运行文件夹  " + empty(agent.workingDirectory, "未提供"), 12, UiKit.MUTED, Typeface.NORMAL);
        cwd.setMaxLines(3);
        meta.addView(cwd, UiKit.margins(-1, -2, 0, 7, 0, 0, this));
        if ("codex".equals(agent.kind) || "claude".equals(agent.kind) || "antigravity".equals(agent.kind)) {
            TextView sessionId = UiKit.text(this, sessionIdLabel(agent.kind) + "  " + empty(agent.sessionId, "未识别"), 11, UiKit.MUTED, Typeface.NORMAL);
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
            history.setOnClickListener(view -> showHistory(agent, false));
            card.addView(history, UiKit.margins(-1, -2, 0, 8, 0, 0, this));
        }
        return card;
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

    private TextView providerBadge(String kind) {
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
        badge.setBackground(UiKit.background(Color.rgb(12, 20, 30), 24, color, 1, this));
        return badge;
    }

    private static String sessionIdLabel(String kind) {
        if ("codex".equals(kind)) return "Codex UUID";
        if ("claude".equals(kind)) return "Claude 会话 ID";
        if ("antigravity".equals(kind)) return "Antigravity 对话 ID";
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

    private void showDrawer() {
        if (dashboard == null) return;
        Dialog dialog = new Dialog(this, android.R.style.Theme_Material_NoActionBar);
        LinearLayout content = UiKit.vertical(this);
        content.setPadding(UiKit.dp(this, 18), UiKit.dp(this, 22), UiKit.dp(this, 14), UiKit.dp(this, 20));
        content.setBackgroundColor(Color.rgb(10, 16, 24));
        TextView title = UiKit.text(this, "工作站目录", 21, UiKit.TEXT, Typeface.BOLD);
        content.addView(title);
        TextView hint = UiKit.text(this, "大类 / Project / Agent", 11, UiKit.MUTED, Typeface.NORMAL);
        content.addView(hint, UiKit.margins(-1, -2, 0, 4, 0, 12, this));
        TextView all = drawerRow("全部 Agent", 0, UiKit.ACCENT, selectedGroupId == null && selectedProjectId == null && selectedAgentId == null);
        all.setOnClickListener(view -> {
            selectedGroupId = null;
            selectedProjectId = null;
            selectedAgentId = null;
            dialog.dismiss();
            renderDashboardBody();
        });
        content.addView(all);
        UiKit.addDivider(content, 0);
        ScrollView treeScroll = new ScrollView(this);
        LinearLayout tree = UiKit.vertical(this);
        treeScroll.addView(tree, new ScrollView.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        for (Models.ProjectGroup group : dashboard.groups) {
            TextView groupRow = drawerRow("▾  " + group.name, 0, UiKit.TEXT, group.id.equals(selectedGroupId));
            groupRow.setOnClickListener(view -> {
                selectedGroupId = group.id;
                selectedProjectId = null;
                selectedAgentId = null;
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
                    dialog.dismiss();
                    renderDashboardBody();
                });
                tree.addView(projectRow);
                for (Models.Agent agent : dashboard.agentsIn(project.id)) {
                    String prefix = providerSymbol(agent.kind);
                    View agentRow = drawerAgentRow(agent, prefix, agent.id.equals(selectedAgentId));
                    agentRow.setOnClickListener(view -> {
                        selectedGroupId = null;
                        selectedProjectId = null;
                        selectedAgentId = agent.id;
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
                            sessionStore.clear();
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
        int token = screenGeneration;
        button.setEnabled(false);
        button.setAlpha(0.55f);
        button.setText("正在恢复并验证…");
        submitIo(() -> {
            SessionConfig fresh = client.ensureFresh(session);
            if (fresh != session) {
                sessionStore.save(fresh);
                session = fresh;
            }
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
        boolean direct = directTerminal(agent);
        terminalAgent = agent;
        screen = Screen.TERMINAL;
        int token = ++screenGeneration;
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        LinearLayout page = UiKit.vertical(this);
        page.setBackgroundColor(UiKit.BG);
        LinearLayout toolbar = UiKit.horizontal(this);
        toolbar.setPadding(UiKit.dp(this, 7), 0, UiKit.dp(this, 12), 0);
        toolbar.setBackgroundColor(Color.rgb(11, 17, 26));
        toolbar.addView(toolbarButton("‹", view -> showDashboard()), new LinearLayout.LayoutParams(UiKit.dp(this, 48), UiKit.dp(this, 48)));
        LinearLayout titles = UiKit.vertical(this);
        titles.addView(UiKit.text(this, agent.name, 16, UiKit.TEXT, Typeface.BOLD));
        terminalStateView = UiKit.text(this, "● 正在连接终端画面", 10, UiKit.WARNING, Typeface.NORMAL);
        titles.addView(terminalStateView, UiKit.margins(-1, -2, 0, 3, 0, 0, this));
        toolbar.addView(titles, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        if (hasProviderHistory(agent)) {
            TextView history = toolbarButton("历史", null);
            history.setOnClickListener(view -> showHistory(terminalAgent, true));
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

    private void pollTerminalFrame(int token, int failures) {
        if (screen != Screen.TERMINAL || token != screenGeneration || terminalAgent == null || terminalAgent.task == null) return;
        Models.Task requestedTask = terminalAgent.task;
        if (previewMode) {
            Models.TerminalFrame frame = PreviewData.terminalFrame(requestedTask.id);
            updateTerminalFrameContent(frame.content + previewTerminalSuffix);
            terminalStateView.setText("● 实时 · " + formatTime(frame.capturedAt));
            terminalStateView.setTextColor(UiKit.SUCCESS);
            handler.postDelayed(() -> pollTerminalFrame(token, 0), 1000);
            return;
        }
        submitIo(() -> {
            SessionConfig fresh = client.ensureFresh(session);
            if (fresh != session) {
                sessionStore.save(fresh);
                session = fresh;
            }
            return client.terminalFrame(session, identity, requestedTask.id);
        }, frame -> {
            if (screen != Screen.TERMINAL || token != screenGeneration) return;
            updateTerminalFrameContent(frame.content);
            terminalStateView.setText("● 实时 · " + formatTime(frame.capturedAt));
            terminalStateView.setTextColor(UiKit.SUCCESS);
            handler.postDelayed(() -> pollTerminalFrame(token, 0), 1250);
        }, error -> {
            if (screen != Screen.TERMINAL || token != screenGeneration) return;
            refreshTerminalBinding(token, failures + 1, requestedTask.id, error);
        });
    }

    private void refreshTerminalBinding(int token, int failures, String failedTaskId, Throwable frameError) {
        if (screen != Screen.TERMINAL || token != screenGeneration || terminalAgent == null) return;
        terminalStateView.setText(failures < 3
                ? "● 终端绑定可能已变化，正在同步"
                : "● 读取失败，正在同步 · " + compactStatusError(frameError));
        terminalStateView.setTextColor(UiKit.WARNING);
        String agentId = terminalAgent.id;
        submitIo(() -> {
            SessionConfig fresh = client.ensureFresh(session);
            if (fresh != session) {
                sessionStore.save(fresh);
                session = fresh;
            }
            return client.dashboard(session, identity);
        }, updated -> {
            if (screen != Screen.TERMINAL || token != screenGeneration) return;
            dashboard = updated;
            Models.Agent refreshed = dashboard.agent(agentId);
            if (refreshed == null) {
                terminalStateView.setText("● 这个 Agent 已不在当前工作区");
                terminalStateView.setTextColor(UiKit.WARNING);
                return;
            }
            terminalAgent = refreshed;
            long delay = Math.min(5000, 800L + failures * 400L);
            if (refreshed.task == null || !refreshed.task.active || !refreshed.capabilities.terminal) {
                terminalStateView.setText("● 电脑端正在重新验证 CLI 终端");
                terminalStateView.setTextColor(UiKit.WARNING);
                handler.postDelayed(
                        () -> refreshTerminalBinding(token, failures + 1, failedTaskId, frameError),
                        delay
                );
                return;
            }
            boolean taskChanged = !failedTaskId.equals(refreshed.task.id);
            terminalStateView.setText(taskChanged
                    ? "● 已同步新的终端绑定"
                    : "● 终端已重新验证，正在读取");
            terminalStateView.setTextColor(taskChanged ? UiKit.SUCCESS : UiKit.WARNING);
            handler.postDelayed(() -> pollTerminalFrame(token, taskChanged ? 0 : failures), taskChanged ? 100 : delay);
        }, error -> {
            if (screen != Screen.TERMINAL || token != screenGeneration) return;
            terminalStateView.setText("● 同步终端绑定失败 · " + compactStatusError(error));
            terminalStateView.setTextColor(UiKit.WARNING);
            long delay = Math.min(5000, 1200L + failures * 500L);
            handler.postDelayed(
                    () -> refreshTerminalBinding(token, failures + 1, failedTaskId, frameError),
                    delay
            );
        });
    }

    private void sendTerminalMessage(TextView send, int token) {
        if (terminalAgent == null || terminalAgent.task == null) return;
        String message = terminalInput.getText().toString();
        if (message.trim().isEmpty()) {
            terminalInput.setError("请输入命令。");
            return;
        }
        if (previewMode) {
            previewTerminalSuffix += "\n\n› " + message.trim() + "\n• 预览模式：命令未发送到真实电脑。";
            terminalInput.setText("");
            pollTerminalFrame(token, 0);
            return;
        }
        Models.Task task = terminalAgent.task;
        String agentId = terminalAgent.id;
        setBusy(send, true, "发送中");
        submitIo(() -> {
            SessionConfig fresh = client.ensureFresh(session);
            if (fresh != session) {
                sessionStore.save(fresh);
                session = fresh;
            }
            // The task status/version may change while this terminal screen is
            // open. Resolve the Agent's current live binding immediately before
            // the signed write instead of sending the version captured on entry.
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
            dashboard = updated;
            Models.Agent refreshed = dashboard.agent(terminalAgent.id);
            if (refreshed != null) terminalAgent = refreshed;
            terminalInput.setText("");
            setBusy(send, false, "发送");
            toast("process-monitor".equals(task.adapter)
                    ? "命令已发送到已验证的原始 CLI 窗口"
                    : "命令已发送到已验证的 tmux 窗格");
        }, error -> {
            if (screen != Screen.TERMINAL || token != screenGeneration) return;
            setBusy(send, false, "发送");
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

    private void showHistory(Models.Agent agent, boolean returnToTerminal) {
        if (!hasProviderHistory(agent)) return;
        clearPendingTerminalScrollSync();
        historyAgent = agent;
        historyReturnsToTerminal = returnToTerminal;
        historyEntries.clear();
        historyBefore = null;
        historySourceBytes = 0;
        historyLastScannedBytes = 0;
        historyLoading = false;
        historyPageLoaded = false;
        historyWindowTrimmed = false;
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
        TextView refresh = toolbarButton("最新", view -> reloadHistoryLatest(token));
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
        Models.Agent candidate = historyAgent;
        if (historyReturnsToTerminal && candidate != null && dashboard != null) {
            Models.Agent refreshed = dashboard.agent(candidate.id);
            if (refreshed != null) candidate = refreshed;
        }
        if (historyReturnsToTerminal
                && candidate != null
                && candidate.task != null
                && candidate.task.active
                && candidate.capabilities.terminal) {
            showTerminal(candidate);
        } else {
            showDashboard();
        }
    }

    private void reloadHistoryLatest(int token) {
        if (screen != Screen.HISTORY || token != screenGeneration || historyLoading) return;
        historyEntries.clear();
        historyBefore = null;
        historySourceBytes = 0;
        historyLastScannedBytes = 0;
        historyPageLoaded = false;
        historyWindowTrimmed = false;
        renderHistoryBody(false, false);
        loadHistoryPage(token, false);
    }

    private void loadHistoryPage(int token, boolean older) {
        if (screen != Screen.HISTORY || token != screenGeneration || historyAgent == null || historyLoading) return;
        if (older && historyPageLoaded && historyBefore == null) return;
        historyLoading = true;
        if (historyLoadOlderView != null) setBusy(historyLoadOlderView, true, "正在分段读取…");
        if (historyStateView != null) historyStateView.setText("正在读取最多 512 KiB 的记录片段…");
        final String agentId = historyAgent.id;
        final Long before = older ? historyBefore : null;
        if (previewMode) {
            handler.postDelayed(() -> acceptHistoryPage(token, older, PreviewData.historyPage(agentId, before)), 180);
            return;
        }
        submitIo(() -> {
            SessionConfig fresh = client.ensureFresh(session);
            if (fresh != session) {
                sessionStore.save(fresh);
                session = fresh;
            }
            return client.history(session, identity, agentId, before, 12);
        }, page -> acceptHistoryPage(token, older, page), error -> {
            if (screen != Screen.HISTORY || token != screenGeneration) return;
            historyLoading = false;
            historyPageLoaded = true;
            renderHistoryBody(false, false);
            toast("历史读取失败：" + friendlyError(error), Toast.LENGTH_LONG);
        });
    }

    private void acceptHistoryPage(int token, boolean older, Models.HistoryPage page) {
        if (screen != Screen.HISTORY || token != screenGeneration || historyAgent == null) return;
        if (!historyAgent.id.equals(page.agentId)) return;
        int oldHeight = historyBody == null ? 0 : historyBody.getHeight();
        int oldScrollY = historyScroll == null ? 0 : historyScroll.getScrollY();
        if (!older) historyEntries.clear();
        if (older) {
            List<Models.HistoryEntry> additions = new ArrayList<>();
            for (Models.HistoryEntry candidate : page.entries) {
                if (!containsHistoryEntry(candidate.id)) additions.add(candidate);
            }
            historyEntries.addAll(0, additions);
        } else {
            historyEntries.addAll(page.entries);
        }
        while (historyEntries.size() > 120) {
            historyEntries.remove(historyEntries.size() - 1);
            historyWindowTrimmed = true;
        }
        historyBefore = page.hasMore ? page.nextBefore : null;
        historySourceBytes = page.sourceBytes;
        historyLastScannedBytes = page.scannedBytes;
        historyLoading = false;
        historyPageLoaded = true;
        renderHistoryBody(older, !older, oldHeight, oldScrollY);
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
                providerDisplayName(historyAgent.kind) + " · " + sessionIdLabel(historyAgent.kind),
                11, UiKit.MUTED, Typeface.BOLD));
        TextView identifier = UiKit.text(this, empty(historyAgent.sessionId, "由电脑端安全解析"), 11, UiKit.TEXT, Typeface.NORMAL);
        identifier.setTextIsSelectable(!historyAgent.sessionId.isBlank());
        identifier.setMaxLines(4);
        information.addView(identifier, UiKit.margins(-1, -2, 0, 6, 0, 0, this));
        TextView bounded = UiKit.text(this,
                "每次仅向前扫描最多 512 KiB；不会一次载入整份文件，也不会暂停或操作当前 CLI。",
                11, UiKit.MUTED, Typeface.NORMAL);
        bounded.setLineSpacing(0, 1.15f);
        information.addView(bounded, UiKit.margins(-1, -2, 0, 7, 0, 0, this));
        historyBody.addView(information);

        historyStateView = UiKit.text(this, historyStateText(), 11,
                historyLoading ? UiKit.WARNING : UiKit.MUTED, Typeface.NORMAL);
        historyBody.addView(historyStateView, UiKit.margins(-1, -2, 2, 10, 2, 10, this));

        if (historyPageLoaded) {
            String label = historyBefore != null
                    ? (historyEntries.isEmpty() ? "继续向前扫描" : "加载更早记录")
                    : "已到当前记录最早处";
            historyLoadOlderView = UiKit.action(this, label, false);
            historyLoadOlderView.setEnabled(historyBefore != null && !historyLoading);
            historyLoadOlderView.setAlpha(historyBefore != null ? 1f : 0.5f);
            if (historyBefore != null) {
                int token = screenGeneration;
                historyLoadOlderView.setOnClickListener(view -> loadHistoryPage(token, true));
            }
            historyBody.addView(historyLoadOlderView, UiKit.margins(-1, -2, 0, 0, 0, 12, this));
        } else {
            historyLoadOlderView = null;
        }

        if (historyEntries.isEmpty()) {
            TextView empty = UiKit.text(this,
                    historyLoading ? "正在读取最近的对话记录…" : "这个片段内没有可显示的用户或 Agent 消息。",
                    14, UiKit.MUTED, Typeface.NORMAL);
            empty.setGravity(Gravity.CENTER);
            empty.setPadding(0, UiKit.dp(this, 56), 0, UiKit.dp(this, 56));
            historyBody.addView(empty);
        } else {
            for (Models.HistoryEntry entry : historyEntries) historyBody.addView(historyEntryView(entry));
        }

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
        card.addView(UiKit.text(this,
                (user ? "你" : providerDisplayName(historyAgent.kind)) + " · " + timestamp,
                11,
                user ? UiKit.ACCENT : UiKit.SUCCESS,
                Typeface.BOLD));
        TextView text = UiKit.text(this, entry.text, 14, UiKit.TEXT, Typeface.NORMAL);
        text.setTextIsSelectable(true);
        text.setLineSpacing(0, 1.18f);
        card.addView(text, UiKit.margins(-1, -2, 0, 8, 0, 0, this));
        if (entry.truncated) {
            card.addView(UiKit.text(this, "此条消息过长，仅显示前 4000 个字符。", 10, UiKit.WARNING, Typeface.NORMAL),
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
        if (historyLoading) return "正在读取最多 512 KiB 的记录片段…";
        if (!historyPageLoaded) return "准备读取最近记录…";
        String text = "当前显示 " + historyEntries.size() + " 条 · 文件 " + formatBytes(historySourceBytes)
                + " · 本次扫描 " + formatBytes(historyLastScannedBytes);
        if (historyWindowTrimmed) text += " · 为保持流畅仅保留 120 条";
        return text;
    }

    private static String providerDisplayName(String kind) {
        if ("codex".equals(kind)) return "Codex";
        if ("claude".equals(kind)) return "Claude";
        if ("antigravity".equals(kind)) return "Antigravity";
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
            client.interrupt(session, identity, task.id, task.version);
            return client.dashboard(session, identity);
        }, updated -> {
            if (screen != Screen.TERMINAL || token != screenGeneration) return;
            dashboard = updated;
            Models.Agent refreshed = dashboard.agent(terminalAgent.id);
            if (refreshed != null) terminalAgent = refreshed;
            toast("已发送中断信号");
        }, error -> {
            if (screen == Screen.TERMINAL && token == screenGeneration) toast(friendlyError(error));
        });
    }

    private void refreshTerminalAgent(int token) {
        if (previewMode || session == null) return;
        submitIo(() -> client.dashboard(session, identity), updated -> {
            if (screen != Screen.TERMINAL || token != screenGeneration || terminalAgent == null) return;
            dashboard = updated;
            Models.Agent refreshed = dashboard.agent(terminalAgent.id);
            if (refreshed != null) terminalAgent = refreshed;
        }, ignored -> {});
    }

    private void scheduleDashboardRefresh(int token) {
        handler.postDelayed(() -> {
            if (screen != Screen.DASHBOARD || token != screenGeneration) return;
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
        if (dashboardRefreshInFlight) return;
        dashboardRefreshInFlight = true;
        submitIo(() -> {
            SessionConfig fresh = client.ensureFresh(session);
            if (fresh != session) {
                sessionStore.save(fresh);
                session = fresh;
            }
            return client.dashboard(session, identity);
        }, updated -> {
            dashboardRefreshInFlight = false;
            if (screen != Screen.DASHBOARD || token != screenGeneration) return;
            dashboardRefreshFailures = 0;
            updateDashboardConnectionIndicator();
            dashboard = updated;
            chooseInitialSelection();
            renderDashboardBody();
            if (reschedule) scheduleDashboardRefresh(token);
            else toast("工作站状态已刷新");
        }, error -> {
            dashboardRefreshInFlight = false;
            if (screen != Screen.DASHBOARD || token != screenGeneration) return;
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
            sessionStore.clear();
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

    private void toast(String text) {
        Toast.makeText(this, text, Toast.LENGTH_SHORT).show();
    }

    private void toast(String text, int duration) {
        Toast.makeText(this, text, duration).show();
    }

    private static String friendlyError(Throwable error) {
        if (error instanceof AgentConsoleClient.ApiException && error.getMessage() != null) return error.getMessage();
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
