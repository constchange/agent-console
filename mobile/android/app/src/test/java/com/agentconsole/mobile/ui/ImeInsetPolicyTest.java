package com.agentconsole.mobile.ui;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

public final class ImeInsetPolicyTest {
    @Test
    public void liftsContentByImeOverlapNotAlreadyHandledNavigationBar() {
        assertEquals(676, ImeInsetPolicy.additionalBottomLift(true, true, 724, 48));
    }

    @Test
    public void legacyResizeOrHiddenImeNeedsNoManualLift() {
        assertEquals(0, ImeInsetPolicy.additionalBottomLift(false, true, 724, 48));
        assertEquals(0, ImeInsetPolicy.additionalBottomLift(true, false, 724, 48));
    }

    @Test
    public void malformedSmallerImeInsetCannotCreateNegativePadding() {
        assertEquals(0, ImeInsetPolicy.additionalBottomLift(true, true, 20, 48));
    }
}
