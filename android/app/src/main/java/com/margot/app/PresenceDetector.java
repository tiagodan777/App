package com.margot.app;

import java.util.ArrayList;
import java.util.List;

/**
 * Parado vs. em movimento. Mesmas regras que PresenceDetector em iOS (LocationPolicy.swift) e
 * que a simulação PHP. Parado: pelo menos 120 s de posições (>=3) todas a 30-80 m da melhor.
 * Sai de parado: uma posição fiável a andar (<=25 m e >=2 m/s) ou longe da âncora.
 */
public final class PresenceDetector {
    public static final double STILL_FOR_MS = 120_000, WINDOW_MS = 180_000;
    public static final int NONE = 0, BECAME_STATIONARY = 1, BECAME_MOVING = 2;
    private boolean stationary;
    private LocationPolicy.Fix anchor;
    private final List<LocationPolicy.Fix> samples = new ArrayList<>();

    public boolean isStationary() { return stationary; }
    public LocationPolicy.Fix anchor() { return anchor; }

    static double stillRadius(LocationPolicy.Fix a, LocationPolicy.Fix b) {
        return Math.max(30, Math.min(80, a.accuracy + b.accuracy));
    }

    static double exitDistance(LocationPolicy.Fix anchor, LocationPolicy.Fix fix) {
        return Math.max(60, Math.min(150, anchor.accuracy + fix.accuracy + 30));
    }

    public void reset() { stationary = false; anchor = null; samples.clear(); }

    /** @return true when this left the stationary state. */
    public boolean forceMoving() {
        boolean was = stationary;
        reset();
        return was;
    }

    public int observe(LocationPolicy.Fix fix) {
        if (!(fix.accuracy > 0) || fix.accuracy > LocationPolicy.MAX_ACCURACY
            || !Double.isFinite(fix.latitude) || !Double.isFinite(fix.longitude)) return NONE;
        boolean walking = fix.accuracy <= 25 && Double.isFinite(fix.speed) && fix.speed >= 2;
        if (stationary && anchor != null) {
            if (fix.capturedAt <= anchor.capturedAt) return NONE;
            if (walking || LocationPolicy.distance(anchor, fix) > exitDistance(anchor, fix)) {
                reset();
                samples.add(fix);
                return BECAME_MOVING;
            }
            return NONE;
        }
        if (!samples.isEmpty() && fix.capturedAt <= samples.get(samples.size() - 1).capturedAt) return NONE;
        if (walking || (fix.accuracy <= 25 && Double.isFinite(fix.speed) && fix.speed >= 1)) {
            samples.clear();
            samples.add(fix);
            return NONE;
        }
        samples.add(fix);
        samples.removeIf(sample -> fix.capturedAt - sample.capturedAt > WINDOW_MS);
        // Drop the oldest readings until every reading fits around the best one.
        while (samples.size() > 1 && !allAround(best())) samples.remove(0);
        if (samples.size() < 3 || fix.capturedAt - samples.get(0).capturedAt < STILL_FOR_MS) return NONE;
        stationary = true;
        anchor = best();
        samples.clear();
        return BECAME_STATIONARY;
    }

    private LocationPolicy.Fix best() {
        LocationPolicy.Fix best = samples.get(0);
        for (LocationPolicy.Fix sample : samples) if (sample.accuracy < best.accuracy) best = sample;
        return best;
    }

    private boolean allAround(LocationPolicy.Fix best) {
        for (LocationPolicy.Fix sample : samples) {
            if (LocationPolicy.distance(best, sample) > stillRadius(best, sample)) return false;
        }
        return true;
    }
}
