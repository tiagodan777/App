package com.margot.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** Still-here confirmation (coarse indoor fixes) and watchdog decisions. Pure logic, no device. */
public final class LocationPresenceTest {
    private static final long NOW_NS = 10_000_000_000_000L;
    private static final long WALL = 1_800_000_000_000L;

    private static boolean still(float accuracy, long coarseTime, long ageNs, long preciseTime,
                                 long genuineAt, float distance, boolean believedStill) {
        return BackgroundLocationService.confirmsStillHere(accuracy, coarseTime, NOW_NS - ageNs, NOW_NS,
            preciseTime, genuineAt, distance, believedStill);
    }

    @Test public void coarseIndoorFixConfirmsAStillMember() {
        assertTrue(still(300, WALL, 2_000_000_000L, WALL - 180_000, WALL - 180_000, 80, true));
    }

    @Test public void preciseFixesUseTheNormalPathNotTheConfirmation() {
        assertFalse(still(60, WALL, 0, WALL - 180_000, WALL - 180_000, 10, true));
    }

    @Test public void neverConfirmsAMemberWhoMayBeMoving() {
        assertFalse(still(300, WALL, 0, WALL - 180_000, WALL - 180_000, 10, false));
    }

    @Test public void rejectsFarOrTooCoarseOrStaleEvidence() {
        assertFalse(still(300, WALL, 0, WALL - 180_000, WALL - 180_000, 151, true));
        assertFalse(still(501, WALL, 0, WALL - 180_000, WALL - 180_000, 10, true));
        assertFalse(still(300, WALL, 91_000_000_000L, WALL - 180_000, WALL - 180_000, 10, true));
        assertFalse(still(300, WALL - 200_000, 0, WALL - 180_000, WALL - 180_000, 10, true));
    }

    @Test public void confirmationsCannotRenewThemselvesBeyondThirtyMinutes() {
        long genuine = WALL - BackgroundLocationService.STILL_HERE_MAX_PRECISE_AGE_MS - 1;
        // The previous confirmation is recent, but the last genuine precise fix is too old.
        assertFalse(still(300, WALL, 0, WALL - 180_000, genuine, 10, true));
        assertFalse(still(300, WALL, 0, WALL - 180_000, 0, 10, true));
    }

    @Test public void watchdogRestartsOnlyWhereAndroidAllowsIt() {
        assertEquals(LocationWatchdogWorker.IGNORE, LocationWatchdogWorker.decide(false, true, true, true));
        assertEquals(LocationWatchdogWorker.IGNORE, LocationWatchdogWorker.decide(true, false, true, true));
        assertEquals(LocationWatchdogWorker.RESTART, LocationWatchdogWorker.decide(true, true, true, true));
        assertEquals(LocationWatchdogWorker.NOTIFY, LocationWatchdogWorker.decide(true, true, false, true));
        assertEquals(LocationWatchdogWorker.NOTIFY, LocationWatchdogWorker.decide(true, true, true, false));
    }

    @Test public void gpsFallbackOnlyWhenCoarseConfirmationsAreMissing() {
        LocationAcquisitionPolicy acquisition = new LocationAcquisitionPolicy(0);
        LocationPolicy.Fix fix = new LocationPolicy.Fix(38, -25, 20, WALL, 0);
        acquisition.observe(fix, 0);
        acquisition.update(true, true, fix, 200_000);   // quiet: background + sustained rest
        assertTrue(acquisition.quiet);
        acquisition.observe(fix, 300_000);              // Wi-Fi confirmation keeps arriving
        assertFalse(acquisition.needsFallbackBurst(500_000, 180_000));
        // Mobile data only: nothing usable for > 180 s + 60 s.
        assertTrue(acquisition.needsFallbackBurst(541_000, 180_000));
        assertFalse("bounded to one burst per interval", acquisition.needsFallbackBurst(600_000, 180_000));
    }

    @Test public void watchdogNotifiesOncePerStop() {
        long hour = 60 * 60_000L;
        assertTrue("first stop ever", LocationWatchdogWorker.shouldNotify(0, WALL - hour));
        assertFalse("same stop, a day later", LocationWatchdogWorker.shouldNotify(WALL, WALL - hour));
        assertFalse("same stop, service never ran", LocationWatchdogWorker.shouldNotify(WALL, 0));
        assertTrue("service ran again, then stopped", LocationWatchdogWorker.shouldNotify(WALL, WALL + hour));
    }
}
