package com.agentconsole.mobile;

import android.content.Intent;
import android.os.SystemClock;
import android.view.View;
import android.view.ViewGroup;
import android.widget.EditText;

import androidx.test.core.app.ActivityScenario;
import androidx.test.core.app.ApplicationProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;

import com.agentconsole.mobile.notifications.AgentReplyNotifications;

import org.junit.Test;
import org.junit.runner.RunWith;

import static org.junit.Assert.assertNotNull;

/** A reply action opens the verified live terminal, not the introduction card. */
@RunWith(AndroidJUnit4.class)
public final class ReplyTerminalNavigationSmokeTest {
    @Test
    public void replyIntentOpensTheRequestedAgentTerminal() {
        Intent intent = new Intent(ApplicationProvider.getApplicationContext(), MainActivity.class)
                .putExtra("preview", true)
                .putExtra(AgentReplyNotifications.EXTRA_OPEN_AGENT_ID, "agent-codex")
                .putExtra(AgentReplyNotifications.EXTRA_OPEN_AGENT_TERMINAL, true);
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(intent)) {
            SystemClock.sleep(450);
            scenario.onActivity(activity -> assertNotNull(findComposer(
                    activity.findViewById(android.R.id.content)
            )));
        }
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
}
