package com.agentconsole.mobile.ui;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.ColorDrawable;
import android.os.Build;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

import androidx.activity.ComponentDialog;
import androidx.activity.OnBackPressedCallback;

import org.json.JSONObject;

/** One-document, offline Markdown + KaTeX full-screen viewer. */
public final class MarkdownDocumentViewer {
    private static final String ASSET_URL = "file:///android_asset/document-viewer/index.html";

    private final Activity activity;
    private final SingleDocumentCachePolicy cachePolicy = new SingleDocumentCachePolicy();
    private final Runnable visibilityChanged;
    private ComponentDialog dialog;
    private FrameLayout documentHolder;
    private TextView stateView;
    private WebView cachedWebView;
    private String pendingKey;
    private boolean documentReady;

    public MarkdownDocumentViewer(Activity activity, Runnable visibilityChanged) {
        this.activity = activity;
        this.visibilityChanged = visibilityChanged == null ? () -> {} : visibilityChanged;
    }

    /**
     * Opens a loading shell for a new document, or immediately reattaches the
     * single compiled WebView when the same document is selected again.
     *
     * @return true when the cached document was shown and no network read is needed.
     */
    public boolean begin(String key, String title, String subtitle) {
        boolean discarded = cachePolicy.select(key);
        if (discarded) destroyCachedWebView();
        pendingKey = key;
        showShell(title, subtitle);
        if (!discarded && cachedWebView != null && documentReady) {
            attachCachedWebView();
            return true;
        }
        showLoadingState("正在安全读取完整消息并排版…");
        return false;
    }

    public long generation() {
        return cachePolicy.generation();
    }

    public boolean accepts(String key, long generation) {
        return cachePolicy.matches(key) && cachePolicy.generation() == generation;
    }

    public boolean isOpen() {
        return dialog != null && dialog.isShowing();
    }

    @SuppressLint("SetJavaScriptEnabled")
    public void display(String key, long generation, String markdown) {
        if (!accepts(key, generation)) return;
        destroyCachedWebView();
        documentReady = false;
        WebView webView = new WebView(activity);
        cachedWebView = webView;
        webView.setBackgroundColor(UiKit.BG);
        webView.setContentDescription("Markdown 与 LaTeX 排版正文");
        webView.setVerticalScrollBarEnabled(true);
        webView.setHorizontalScrollBarEnabled(false);
        webView.setScrollbarFadingEnabled(true);
        webView.setOverScrollMode(View.OVER_SCROLL_IF_CONTENT_SCROLLS);
        webView.setLongClickable(true);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(false);
        settings.setDatabaseEnabled(false);
        settings.setGeolocationEnabled(false);
        settings.setAllowContentAccess(false);
        // Local file access is needed only for the three APK-bundled renderer
        // assets and KaTeX fonts. File pages cannot reach network or other file
        // URLs, and the WebView has no JavaScript bridge.
        settings.setAllowFileAccess(true);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setBlockNetworkLoads(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        settings.setSupportMultipleWindows(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setMediaPlaybackRequiresUserGesture(true);
        settings.setBuiltInZoomControls(true);
        settings.setDisplayZoomControls(false);
        settings.setLoadWithOverviewMode(false);
        settings.setUseWideViewPort(false);
        settings.setTextZoom(100);
        if (Build.VERSION.SDK_INT >= 26) settings.setSafeBrowsingEnabled(true);

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return true;
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                if (view != cachedWebView || !ASSET_URL.equals(url) || !accepts(key, generation)) return;
                renderMarkdownInChunks(view, key, generation, markdown == null ? "" : markdown);
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (!request.isForMainFrame() || view != cachedWebView) return;
                showFailureState("离线排版资源无法载入。请关闭后重试。");
            }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                if (view == cachedWebView) {
                    destroyCachedWebView();
                    cachePolicy.clear();
                    pendingKey = null;
                    showFailureState("系统 WebView 已重新启动，本次缓存已清除。请关闭后重试。");
                }
                return true;
            }
        });
        webView.loadUrl(ASSET_URL);
    }

    /** Avoids one multi-megabyte renderer IPC message for unusually long replies. */
    private void renderMarkdownInChunks(WebView webView, String key, long generation, String markdown) {
        webView.evaluateJavascript("window.__agentConsoleDocumentChunks=[]", ignored ->
                appendMarkdownChunk(webView, key, generation, markdown, 0));
    }

    private void appendMarkdownChunk(
            WebView webView,
            String key,
            long generation,
            String markdown,
            int cursor
    ) {
        if (webView != cachedWebView || !accepts(key, generation)) return;
        if (cursor >= markdown.length()) {
            webView.evaluateJavascript(
                    "(()=>{const result=window.AgentConsoleRender.render("
                            + "window.__agentConsoleDocumentChunks.join(''));"
                            + "window.__agentConsoleDocumentChunks=null;return result})()",
                    result -> {
                        if (webView != cachedWebView || !accepts(key, generation)) return;
                        documentReady = result != null && !"null".equals(result);
                        if (documentReady) attachCachedWebView();
                        else showFailureState("排版器没有返回结果。请关闭后重试。");
                    }
            );
            return;
        }
        int end = Math.min(markdown.length(), cursor + 48_000);
        if (end < markdown.length()
                && end > cursor
                && Character.isHighSurrogate(markdown.charAt(end - 1))
                && Character.isLowSurrogate(markdown.charAt(end))) {
            end -= 1;
        }
        String part = markdown.substring(cursor, end);
        int nextCursor = end;
        webView.evaluateJavascript(
                "window.__agentConsoleDocumentChunks.push(" + JSONObject.quote(part) + ")",
                ignored -> appendMarkdownChunk(webView, key, generation, markdown, nextCursor)
        );
    }

    public void fail(String key, long generation, String message) {
        if (!accepts(key, generation)) return;
        showFailureState(message == null || message.isBlank() ? "完整消息读取失败。" : message);
    }

    public void dismiss() {
        if (dialog != null) dialog.dismiss();
    }

    public void destroy() {
        pendingKey = null;
        if (dialog != null) dialog.dismiss();
        destroyCachedWebView();
        cachePolicy.clear();
    }

    private void showShell(String title, String subtitle) {
        if (dialog != null) dialog.dismiss();
        ComponentDialog next = new ComponentDialog(activity, android.R.style.Theme_Material_NoActionBar);
        next.getOnBackPressedDispatcher().addCallback(next, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                next.dismiss();
            }
        });

        LinearLayout page = UiKit.vertical(activity);
        page.setBackgroundColor(UiKit.BG);
        LinearLayout toolbar = UiKit.horizontal(activity);
        toolbar.setPadding(UiKit.dp(activity, 7), 0, UiKit.dp(activity, 12), 0);
        toolbar.setBackgroundColor(Color.rgb(11, 17, 26));
        TextView back = UiKit.text(activity, "‹", 30, UiKit.TEXT, Typeface.NORMAL);
        back.setGravity(Gravity.CENTER);
        back.setClickable(true);
        back.setFocusable(true);
        back.setContentDescription("关闭排版查看器");
        back.setOnClickListener(view -> next.dismiss());
        toolbar.addView(back, new LinearLayout.LayoutParams(UiKit.dp(activity, 48), UiKit.dp(activity, 48)));
        LinearLayout headings = UiKit.vertical(activity);
        TextView heading = UiKit.text(activity, title, 16, UiKit.TEXT, Typeface.BOLD);
        heading.setMaxLines(1);
        headings.addView(heading);
        TextView subheading = UiKit.text(activity, subtitle, 10, UiKit.MUTED, Typeface.NORMAL);
        subheading.setMaxLines(1);
        headings.addView(subheading, UiKit.margins(-1, -2, 0, 3, 0, 0, activity));
        toolbar.addView(headings, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        TextView mode = UiKit.text(activity, "MD · LaTeX", 10, UiKit.ACCENT, Typeface.BOLD);
        mode.setGravity(Gravity.CENTER);
        mode.setPadding(UiKit.dp(activity, 9), UiKit.dp(activity, 6), UiKit.dp(activity, 9), UiKit.dp(activity, 6));
        mode.setBackground(UiKit.background(Color.rgb(18, 34, 49), 14, UiKit.ACCENT, 1, activity));
        toolbar.addView(mode);
        page.addView(toolbar, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, UiKit.dp(activity, 58)));

        documentHolder = new FrameLayout(activity);
        documentHolder.setBackgroundColor(UiKit.BG);
        page.addView(documentHolder, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
        next.setContentView(page);
        next.setOnDismissListener(ignored -> {
            if (documentHolder != null && cachedWebView != null && cachedWebView.getParent() == documentHolder) {
                documentHolder.removeView(cachedWebView);
            }
            if (dialog == next) {
                dialog = null;
                documentHolder = null;
                stateView = null;
                visibilityChanged.run();
            }
        });
        dialog = next;
        next.show();
        Window window = next.getWindow();
        if (window != null) {
            window.setBackgroundDrawable(new ColorDrawable(UiKit.BG));
            window.setStatusBarColor(UiKit.BG);
            window.setNavigationBarColor(UiKit.BG);
            window.setLayout(WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.MATCH_PARENT);
        }
        visibilityChanged.run();
    }

    private void showLoadingState(String message) {
        if (documentHolder == null) return;
        documentHolder.removeAllViews();
        LinearLayout loading = UiKit.vertical(activity);
        loading.setGravity(Gravity.CENTER);
        ProgressBar progress = new ProgressBar(activity);
        loading.addView(progress, new LinearLayout.LayoutParams(UiKit.dp(activity, 42), UiKit.dp(activity, 42)));
        stateView = UiKit.text(activity, message, 13, UiKit.MUTED, Typeface.NORMAL);
        stateView.setGravity(Gravity.CENTER);
        loading.addView(stateView, UiKit.margins(-1, -2, 22, 16, 22, 0, activity));
        documentHolder.addView(loading, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));
    }

    private void showFailureState(String message) {
        if (documentHolder == null) return;
        documentHolder.removeAllViews();
        LinearLayout failure = UiKit.vertical(activity);
        failure.setGravity(Gravity.CENTER);
        failure.setPadding(UiKit.dp(activity, 28), UiKit.dp(activity, 28), UiKit.dp(activity, 28), UiKit.dp(activity, 28));
        TextView mark = UiKit.text(activity, "!", 32, UiKit.WARNING, Typeface.BOLD);
        mark.setGravity(Gravity.CENTER);
        failure.addView(mark, new LinearLayout.LayoutParams(UiKit.dp(activity, 48), UiKit.dp(activity, 48)));
        stateView = UiKit.text(activity, message, 14, UiKit.TEXT, Typeface.NORMAL);
        stateView.setGravity(Gravity.CENTER);
        failure.addView(stateView, UiKit.margins(-1, -2, 0, 14, 0, 0, activity));
        TextView close = UiKit.action(activity, "关闭", false);
        close.setOnClickListener(view -> dismiss());
        failure.addView(close, UiKit.margins(120, 48, 0, 18, 0, 0, activity));
        documentHolder.addView(failure, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));
    }

    private void attachCachedWebView() {
        if (documentHolder == null || cachedWebView == null || !documentReady) return;
        ViewGroup parent = (ViewGroup) cachedWebView.getParent();
        if (parent != null) parent.removeView(cachedWebView);
        documentHolder.removeAllViews();
        documentHolder.addView(cachedWebView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));
        cachedWebView.requestFocus();
    }

    private void destroyCachedWebView() {
        documentReady = false;
        WebView webView = cachedWebView;
        cachedWebView = null;
        if (webView == null) return;
        if (webView.getParent() instanceof ViewGroup) ((ViewGroup) webView.getParent()).removeView(webView);
        webView.stopLoading();
        webView.setWebViewClient(null);
        webView.loadUrl("about:blank");
        webView.clearHistory();
        webView.removeAllViews();
        webView.destroy();
    }
}
