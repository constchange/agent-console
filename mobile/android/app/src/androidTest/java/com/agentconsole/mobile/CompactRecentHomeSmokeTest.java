package com.agentconsole.mobile;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.content.Intent;
import android.os.SystemClock;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;

import androidx.test.core.app.ActivityScenario;
import androidx.test.core.app.ApplicationProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;

import com.agentconsole.mobile.ui.UiKit;

import org.junit.Test;
import org.junit.runner.RunWith;

import java.util.ArrayList;
import java.util.List;

/** Device-rendered regression for the two-column, time-ordered Recent Home grid. */
@RunWith(AndroidJUnit4.class)
public final class CompactRecentHomeSmokeTest {
    @Test
    public void recentAgentsRenderAsHalfWidthTwoColumnCardsWithoutCategoryHeaders() {
        Intent intent = new Intent(ApplicationProvider.getApplicationContext(), MainActivity.class)
                .putExtra("preview", true);
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(intent)) {
            SystemClock.sleep(350);
            scenario.onActivity(activity -> {
                View root = activity.findViewById(android.R.id.content);
                ArrayList<View> cards = new ArrayList<>();
                collectAgentCards(root, cards);
                assertEquals(3, cards.size());

                View first = cards.get(0);
                View second = cards.get(1);
                View third = cards.get(2);
                int[] firstPosition = new int[2];
                int[] secondPosition = new int[2];
                int[] thirdPosition = new int[2];
                first.getLocationOnScreen(firstPosition);
                second.getLocationOnScreen(secondPosition);
                third.getLocationOnScreen(thirdPosition);

                assertEquals(firstPosition[1], secondPosition[1]);
                assertTrue(thirdPosition[1] > firstPosition[1]);
                assertTrue(Math.abs(first.getWidth() - second.getWidth()) <= UiKit.dp(activity, 1));
                assertTrue(Math.abs(first.getWidth() - third.getWidth()) <= UiKit.dp(activity, 1));
                assertTrue(first.getWidth() < root.getWidth() / 2);
                assertTrue(first.getWidth() > root.getWidth() * 0.38f);
                assertTrue(first.getHeight() >= UiKit.dp(activity, 98));
                assertTrue(first.getHeight() < UiKit.dp(activity, 124));

                List<String> visibleText = new ArrayList<>();
                collectText(root, visibleText);
                assertTrue(visibleText.contains("最近常用"));
                assertFalse(visibleText.contains("远程工作站"));
                assertFalse(visibleText.contains("实验室"));
            });
        }
    }

    private static void collectAgentCards(View view, List<View> result) {
        CharSequence description = view.getContentDescription();
        if (description != null
                && description.toString().contains(" Agent，")
                && description.toString().contains("，tmux ")) {
            result.add(view);
        }
        if (!(view instanceof ViewGroup group)) return;
        for (int index = 0; index < group.getChildCount(); index++) {
            collectAgentCards(group.getChildAt(index), result);
        }
    }

    private static void collectText(View view, List<String> result) {
        if (view instanceof TextView textView) result.add(textView.getText().toString());
        if (!(view instanceof ViewGroup group)) return;
        for (int index = 0; index < group.getChildCount(); index++) {
            collectText(group.getChildAt(index), result);
        }
    }
}
