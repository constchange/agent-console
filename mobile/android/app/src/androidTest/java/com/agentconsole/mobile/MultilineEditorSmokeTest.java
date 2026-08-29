package com.agentconsole.mobile;

import android.content.Intent;
import android.graphics.Bitmap;
import android.os.SystemClock;
import android.view.View;
import android.view.ViewGroup;
import android.widget.EditText;
import android.widget.TextView;

import androidx.test.core.app.ActivityScenario;
import androidx.test.core.app.ApplicationProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import org.junit.Test;
import org.junit.runner.RunWith;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/** Device-rendered regression for the API 37 scrollbar crash. */
@RunWith(AndroidJUnit4.class)
public final class MultilineEditorSmokeTest {
    @Test
    public void testMultilineEditorDrawsWithImeActionsAndLongText() throws Throwable {
        Intent intent = new Intent(ApplicationProvider.getApplicationContext(), MainActivity.class)
                .putExtra("preview", true);
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(intent)) {
            scenario.onActivity(activity -> requireContentDescriptionPrefix(activity, "Codex Agent").performClick());
            settleAndDraw();
            scenario.onActivity(activity -> requireText(activity, "查看实时终端并输入").performClick());
            settleAndDraw();
            scenario.onActivity(activity -> requireContentDescriptionPrefix(activity, "打开全屏多行编辑器").performClick());
            settleAndDraw();

            scenario.onActivity(activity -> {
                assertNotNull(requireText(activity, "多行输入"));
                assertNotNull(requireText(activity, "清空页面"));
                assertNotNull(requireText(activity, "提交"));
                assertNull(findText(activity, "×"));

                EditText editor = (EditText) requireHint(activity, "输入多行内容…");
                StringBuilder longText = new StringBuilder();
                for (int index = 1; index <= 80; index++) {
                    longText.append("line_").append(index).append('\n');
                }
                editor.setText(longText.toString());
            });
            settleAndDraw();

            scenario.onActivity(activity -> {
                View scrollThumb = requireContentDescriptionPrefix(activity, "多行编辑器滚动位置");
                EditText editor = (EditText) requireHint(activity, "输入多行内容…");
                View submit = requireText(activity, "提交");
                int[] editorLocation = new int[2];
                int[] submitLocation = new int[2];
                editor.getLocationOnScreen(editorLocation);
                submit.getLocationOnScreen(submitLocation);
                assertEquals(View.VISIBLE, scrollThumb.getVisibility());
                assertTrue(scrollThumb.getHeight() > 0);
                assertTrue(editorLocation[1] + editor.getHeight() <= submitLocation[1]);
            });
        }
    }

    private void settleAndDraw() {
        SystemClock.sleep(250);
        Bitmap screenshot = InstrumentationRegistry.getInstrumentation().getUiAutomation().takeScreenshot();
        assertNotNull("Device did not render a screenshot", screenshot);
        screenshot.recycle();
    }

    private View contentRoot(MainActivity activity) {
        return activity.findViewById(android.R.id.content);
    }

    private View requireText(MainActivity activity, String text) {
        View view = findText(activity, text);
        assertNotNull("Missing text: " + text, view);
        return view;
    }

    private View findText(MainActivity activity, String text) {
        return find(contentRoot(activity), view -> view instanceof TextView
                && text.contentEquals(((TextView) view).getText()));
    }

    private View requireHint(MainActivity activity, String hint) {
        View view = find(contentRoot(activity), candidate -> candidate instanceof EditText
                && hint.contentEquals(((EditText) candidate).getHint()));
        assertNotNull("Missing hint: " + hint, view);
        return view;
    }

    private View requireContentDescriptionPrefix(MainActivity activity, String prefix) {
        View view = find(contentRoot(activity), candidate -> candidate.getContentDescription() != null
                && candidate.getContentDescription().toString().startsWith(prefix));
        assertNotNull("Missing content description: " + prefix, view);
        return view;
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
