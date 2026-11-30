package com.margot.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** Same scenarios as tests/ios-location-relaunch.swift (PresenceDetector is shared logic). */
public class PresenceDetectorTest {
    private static final double T0 = 1_800_000_000_000.0;

    private static LocationPolicy.Fix at(double seconds, double metresEast, double accuracy, double speed) {
        return new LocationPolicy.Fix(38, -27 + metresEast / 87_620, accuracy, T0 + seconds * 1000, speed);
    }

    private static PresenceDetector stationary() {
        PresenceDetector detector = new PresenceDetector();
        int event = PresenceDetector.NONE;
        for (int t = 0; t <= 120; t += 30) event = detector.observe(at(t, 0, 10, 0));
        assertEquals(PresenceDetector.BECAME_STATIONARY, event);
        return detector;
    }

    @Test public void twoStillMinutesBecomeStationary() {
        PresenceDetector detector = new PresenceDetector();
        for (int t = 0; t <= 90; t += 30) assertEquals(PresenceDetector.NONE, detector.observe(at(t, 0, 10, 0)));
        assertEquals(PresenceDetector.BECAME_STATIONARY, detector.observe(at(120, 0, 10, 0)));
        assertTrue(detector.isStationary());
    }

    @Test public void androidSparseFixesAlsoWork() {
        PresenceDetector detector = new PresenceDetector();
        assertEquals(PresenceDetector.NONE, detector.observe(at(0, 0, 30, -1)));
        assertEquals(PresenceDetector.NONE, detector.observe(at(60, 15, 45, -1)));
        assertEquals(PresenceDetector.BECAME_STATIONARY, detector.observe(at(125, 5, 35, -1)));
    }

    @Test public void indoorJitterStaysStationary() {
        PresenceDetector detector = stationary();
        for (int i = 0; i < 30; i++) {
            assertEquals(PresenceDetector.NONE, detector.observe(at(150 + 30 * i, i % 2 == 0 ? 0 : 60, 40, -1)));
        }
        assertTrue(detector.isStationary());
    }

    @Test public void walkingOrFarFixLeaves() {
        PresenceDetector walking = stationary();
        assertEquals(PresenceDetector.NONE, walking.observe(at(200, 30, 8, 1.6)));
        assertEquals(PresenceDetector.BECAME_MOVING, walking.observe(at(210, 45, 8, 2.4)));
        assertFalse(walking.isStationary());
        PresenceDetector far = stationary();
        assertEquals(PresenceDetector.BECAME_MOVING, far.observe(at(200, 140, 65, -1)));
    }

    @Test public void busWithShortStopNeverStationary() {
        PresenceDetector detector = new PresenceDetector();
        double x = 0;
        for (int t = 0; t <= 600; t += 5) {
            boolean stopped = t >= 200 && t < 240;
            if (!stopped) x += 50;
            assertEquals(PresenceDetector.NONE, detector.observe(at(t, x, 8, stopped ? 0 : 10)));
        }
    }

    @Test public void slowWalkIsNotStationary() {
        PresenceDetector detector = new PresenceDetector();
        for (int t = 0; t <= 600; t += 10) {
            assertEquals(PresenceDetector.NONE, detector.observe(at(t, t * 0.9, 15, -1)));
        }
    }

    @Test public void coarseFixesAreIgnored() {
        PresenceDetector detector = stationary();
        assertEquals(PresenceDetector.NONE, detector.observe(at(200, 900, 1200, -1)));
        assertTrue(detector.isStationary());
    }

    @Test public void onlyAServerThatKeptPresenceConfirmsIt() {
        assertEquals("stationary", new LocationUploadResult(200, true, true, "", "stationary").presence);
        assertEquals("", new LocationUploadResult(200, true, true, "").presence);
        assertEquals("", new LocationUploadResult(200, true, true, "", null).presence);
    }

    @Test public void ttlDependsOnGeofence() {
        assertEquals(7200, PresenceGeofence.ttlSeconds(true));
        assertEquals(1800, PresenceGeofence.ttlSeconds(false));
    }
}
