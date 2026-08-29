package com.agentconsole.mobile;

import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

import android.content.Intent;
import android.graphics.Bitmap;
import android.os.SystemClock;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebView;
import android.widget.TextView;

import androidx.test.core.app.ActivityScenario;
import androidx.test.core.app.ApplicationProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import com.agentconsole.mobile.ui.MarkdownDocumentViewer;

import org.junit.Test;
import org.junit.runner.RunWith;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import java.lang.reflect.Field;

/** Device-rendered regression for the offline Markdown + KaTeX viewer. */
@RunWith(AndroidJUnit4.class)
public final class MarkdownDocumentViewerSmokeTest {
    @Test
    public void latestCompleteReplyRendersMarkdownMathAndPreservesCode() throws Throwable {
        Intent intent = new Intent(ApplicationProvider.getApplicationContext(), MainActivity.class)
                .putExtra("preview", true);
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(intent)) {
            scenario.onActivity(activity -> requireContentDescriptionPrefix(activity, "Codex Agent").performClick());
            settleAndDraw(250);
            scenario.onActivity(activity -> requireText(activity, "查看实时终端并输入").performClick());
            settleAndDraw(1_300);
            scenario.onActivity(activity -> requireText(activity, "查看最新回复").performClick());
            settleAndDraw(900);

            AtomicReference<WebView> webView = new AtomicReference<>();
            scenario.onActivity(activity -> {
                MarkdownDocumentViewer viewer = field(activity, "markdownDocumentViewer", MarkdownDocumentViewer.class);
                assertTrue(viewer.isOpen());
                WebView view = field(viewer, "cachedWebView", WebView.class);
                assertNotNull(view);
                webView.set(view);
            });

            CountDownLatch evaluated = new CountDownLatch(1);
            AtomicReference<String> result = new AtomicReference<>();
            scenario.onActivity(activity -> webView.get().evaluateJavascript(
                    "JSON.stringify({headings:document.querySelectorAll('h1').length,"
                            + "math:document.querySelectorAll('.katex').length,"
                            + "code:document.querySelector('pre code').textContent})",
                    value -> {
                        result.set(value);
                        evaluated.countDown();
                    }
            ));
            assertTrue("WebView JavaScript did not respond", evaluated.await(5, TimeUnit.SECONDS));
            assertNotNull(result.get());
            assertTrue(result.get().contains("\\\"headings\\\":1"));
            assertTrue(result.get().matches(".*\\\\\"math\\\\\":[1-9][0-9]*.*"));
            assertTrue(result.get().contains("$HOME"));
            assertTrue(result.get().contains("$$literal$$"));
        }
    }

    private void settleAndDraw(long millis) {
        SystemClock.sleep(millis);
        Bitmap screenshot = InstrumentationRegistry.getInstrumentation().getUiAutomation().takeScreenshot();
        assertNotNull("Device did not render a screenshot", screenshot);
        screenshot.recycle();
    }

    private View contentRoot(MainActivity activity) {
        return activity.findViewById(android.R.id.content);
    }

    private View requireText(MainActivity activity, String text) {
        View view = find(contentRoot(activity), candidate -> candidate instanceof TextView
                && text.contentEquals(((TextView) candidate).getText()));
        assertNotNull("Missing text: " + text, view);
        return view;
    }

    private View requireContentDescriptionPrefix(MainActivity activity, String prefix) {
        View view = find(contentRoot(activity), candidate -> candidate.getContentDescription() != null
                && candidate.getContentDescription().toString().startsWith(prefix));
        assertNotNull("Missing content description: " + prefix, view);
        return view;
    }

    private <T> T field(Object owner, String name, Class<T> type) {
        try {
            Field field = owner.getClass().getDeclaredField(name);
            field.setAccessible(true);
            return type.cast(field.get(owner));
        } catch (ReflectiveOperationException error) {
            throw new AssertionError("Missing test field: " + name, error);
        }
    }

    private View find(View root, ViewMatcher matcher) {
        if (matcher.matches(root)) return root;
        if (!(root instanceof ViewGroup)) return null;
        ViewGroup group = (ViewGroup) root;
        for (int index = 0; index < group.getChildCount(); index++) {
            View found = find(group.getChildAt(index), matcher);
            if (found != null) return found;
        }
        return null;
    }

    private interface ViewMatcher {
        boolean matches(View view);
    }
}
