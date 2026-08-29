package com.agentconsole.mobile;

import android.content.Intent;
import android.graphics.Bitmap;
import android.os.ParcelFileDescriptor;
import android.os.SystemClock;
import android.provider.Settings;
import android.accessibilityservice.AccessibilityServiceInfo;
import android.view.View;
import android.view.ViewGroup;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;
import android.widget.EditText;

import androidx.test.core.app.ActivityScenario;
import androidx.test.core.app.ApplicationProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import com.agentconsole.mobile.data.Models;
import com.agentconsole.mobile.data.PreviewData;
import com.agentconsole.mobile.notifications.ReplyAchievementOverlay;

import java.io.InputStream;
import org.junit.Test;
import org.junit.runner.RunWith;

import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

/** Device-rendered regression for the compact, top-left, clickable achievement card. */
@RunWith(AndroidJUnit4.class)
public final class ReplyAchievementOverlaySmokeTest {
    private static final String DESCRIPTION = "Agent 回复成就：Reviewer 已回复，点击打开实时终端";

    @Test
    public void rendersACompactTopLeftCardAndDismissesIt() {
        Intent intent = new Intent(ApplicationProvider.getApplicationContext(), MainActivity.class)
                .putExtra("preview", true);
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(intent)) {
            scenario.onActivity(activity -> ReplyAchievementOverlay.show(activity, completedAgent()));
            SystemClock.sleep(450);
            scenario.onActivity(activity -> {
                View content = activity.findViewById(android.R.id.content);
                View card = findByDescription(content, DESCRIPTION);
                assertNotNull(card);
                int[] location = new int[2];
                card.getLocationOnScreen(location);
                assertTrue(location[0] < content.getWidth() / 4);
                assertTrue(location[1] < content.getHeight() / 4);
                assertTrue(card.getWidth() < content.getWidth() * 0.8f);
                assertTrue(card.isClickable());
            });
            Bitmap screenshot = InstrumentationRegistry.getInstrumentation().getUiAutomation().takeScreenshot();
            assertNotNull(screenshot);
            screenshot.recycle();

            // Hiding the Activity while an entry animation is alive must not
            // leave the static queue blocked for every later notification.
            scenario.moveToState(androidx.lifecycle.Lifecycle.State.CREATED);
            SystemClock.sleep(150);
            scenario.moveToState(androidx.lifecycle.Lifecycle.State.RESUMED);
            scenario.onActivity(activity -> ReplyAchievementOverlay.show(activity, completedAgent()));
            SystemClock.sleep(450);
            scenario.onActivity(activity -> {
                View card = findByDescription(activity.findViewById(android.R.id.content), DESCRIPTION);
                assertNotNull(card);
                card.performClick();
            });
            SystemClock.sleep(300);
            scenario.onActivity(activity -> assertNull(findByDescription(
                    activity.findViewById(android.R.id.content), DESCRIPTION)));

            scenario.onActivity(activity -> ReplyAchievementOverlay.show(activity, completedAgent()));
            SystemClock.sleep(450);
            SystemClock.sleep(4_100);
            scenario.onActivity(activity -> assertNull(findByDescription(
                    activity.findViewById(android.R.id.content), DESCRIPTION)));
        }
    }

    @Test
    public void authorizedCrossAppCardSurvivesBackgroundingAndOpensTheLiveTerminal() throws Exception {
        String packageName = ApplicationProvider.getApplicationContext().getPackageName();
        runShell("appops set " + packageName + " SYSTEM_ALERT_WINDOW allow");
        try {
            long permissionDeadline = SystemClock.uptimeMillis() + 2_000;
            while (!Settings.canDrawOverlays(ApplicationProvider.getApplicationContext())
                    && SystemClock.uptimeMillis() < permissionDeadline) {
                SystemClock.sleep(50);
            }
            assertTrue(Settings.canDrawOverlays(ApplicationProvider.getApplicationContext()));

            Intent intent = new Intent(ApplicationProvider.getApplicationContext(), MainActivity.class)
                    .putExtra("preview", true);
            try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(intent)) {
                scenario.moveToState(androidx.lifecycle.Lifecycle.State.CREATED);
                ReplyAchievementOverlay.show(
                        ApplicationProvider.getApplicationContext(),
                        PreviewData.dashboard().agent("agent-codex")
                );
                SystemClock.sleep(550);

                AccessibilityNodeInfo card = findAccessibilityNode(
                        DESCRIPTION.replace("Reviewer", "Pixel 6 手机端")
                );
                assertNotNull(card);
                assertTrue(card.isClickable());
                assertTrue(card.performAction(AccessibilityNodeInfo.ACTION_CLICK));
                card.recycle();

                SystemClock.sleep(700);
                scenario.onActivity(activity -> assertNotNull(findComposer(
                        activity.findViewById(android.R.id.content)
                )));
            }
        } finally {
            runShell("appops set " + packageName + " SYSTEM_ALERT_WINDOW default");
        }
    }

    private static View findByDescription(View view, String description) {
        if (view.getContentDescription() != null
                && description.contentEquals(view.getContentDescription())) return view;
        if (!(view instanceof ViewGroup group)) return null;
        for (int index = 0; index < group.getChildCount(); index++) {
            View found = findByDescription(group.getChildAt(index), description);
            if (found != null) return found;
        }
        return null;
    }

    private static AccessibilityNodeInfo findAccessibilityNode(String description) {
        android.app.UiAutomation automation = InstrumentationRegistry.getInstrumentation().getUiAutomation();
        AccessibilityServiceInfo serviceInfo = automation.getServiceInfo();
        serviceInfo.flags |= AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS;
        automation.setServiceInfo(serviceInfo);
        for (AccessibilityWindowInfo window : automation.getWindows()) {
            AccessibilityNodeInfo found = findAccessibilityNode(window.getRoot(), description);
            if (found != null) return found;
        }
        return null;
    }

    private static AccessibilityNodeInfo findAccessibilityNode(
            AccessibilityNodeInfo node,
            String description
    ) {
        if (node == null) return null;
        if (node.getContentDescription() != null
                && description.contentEquals(node.getContentDescription())) return node;
        for (int index = 0; index < node.getChildCount(); index++) {
            AccessibilityNodeInfo child = node.getChild(index);
            AccessibilityNodeInfo found = findAccessibilityNode(child, description);
            if (found != null) {
                node.recycle();
                return found;
            }
        }
        node.recycle();
        return null;
    }

    private static EditText findComposer(View view) {
        if (view instanceof EditText input
                && "向 CLI 输入命令…".contentEquals(input.getHint())) return input;
        if (!(view instanceof ViewGroup group)) return null;
        for (int index = 0; index < group.getChildCount(); index++) {
            EditText found = findComposer(group.getChildAt(index));
            if (found != null) return found;
        }
        return null;
    }

    private static void runShell(String command) throws Exception {
        ParcelFileDescriptor descriptor = InstrumentationRegistry.getInstrumentation()
                .getUiAutomation()
                .executeShellCommand(command);
        try (InputStream input = new ParcelFileDescriptor.AutoCloseInputStream(descriptor)) {
            byte[] buffer = new byte[512];
            while (input.read(buffer) >= 0) {
                // Reading to EOF waits until the shell-side appops update has completed.
            }
        }
    }

    private static Models.Agent completedAgent() {
        return new Models.Agent(
                "agent-achievement-test",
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
