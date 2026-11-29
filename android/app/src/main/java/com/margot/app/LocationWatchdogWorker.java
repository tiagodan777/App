package com.margot.app;

import android.Manifest;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.PowerManager;
import android.util.Log;
import androidx.annotation.NonNull;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import java.util.concurrent.TimeUnit;

/**
 * Every ~15 min, checks whether the location service the member enabled has died (process killed
 * by the system or a manufacturer battery manager). It restarts it only where Android allows a
 * location foreground service to start from the background; otherwise it posts, at most every
 * 6 hours, the existing "tap to resume" notification. It never starts anything the member did not
 * enable, and it does nothing while the service is running.
 */
public final class LocationWatchdogWorker extends Worker {
    static final String NAME = "margot-location-watchdog";
    static final int IGNORE = 0, RESTART = 1, NOTIFY = 2;
    static final long NOTIFY_EVERY_MS = 6 * 60 * 60_000L;
    private static final String PREFS = "margot_location_watchdog";
    private static final String NOTIFIED_AT = "resume_notified_at";

    public LocationWatchdogWorker(@NonNull Context context, @NonNull WorkerParameters parameters) {
        super(context, parameters);
    }

    /** Pure decision, unit tested. */
    static int decide(boolean pendingResume, boolean locationEnabled, boolean backgroundLocation,
                      boolean backgroundStartAllowed) {
        if (!pendingResume || !locationEnabled) return IGNORE;
        return backgroundLocation && backgroundStartAllowed ? RESTART : NOTIFY;
    }

    static boolean shouldNotify(long lastNotifiedAt, long now) {
        return lastNotifiedAt <= 0 || now - lastNotifiedAt >= NOTIFY_EVERY_MS || now < lastNotifiedAt;
    }

    static void schedule(Context context) {
        try {
            PeriodicWorkRequest request = new PeriodicWorkRequest.Builder(
                LocationWatchdogWorker.class, 15, TimeUnit.MINUTES).build();
            WorkManager.getInstance(context.getApplicationContext())
                .enqueueUniquePeriodicWork(NAME, ExistingPeriodicWorkPolicy.KEEP, request);
        } catch (RuntimeException unavailable) {
            Log.w("MargotLocation", "Watchdog unavailable: " + unavailable.getClass().getSimpleName());
        }
    }

    static void cancel(Context context) {
        try {
            WorkManager.getInstance(context.getApplicationContext()).cancelUniqueWork(NAME);
        } catch (RuntimeException ignored) { }
    }

    static boolean batteryOptimizationExempt(Context context) {
        PowerManager power = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
        return power != null && power.isIgnoringBatteryOptimizations(context.getPackageName());
    }

    /** Android 12+ only lets a battery-optimisation-exempt app start a foreground service from the background. */
    static boolean backgroundStartAllowed(Context context) {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.S || batteryOptimizationExempt(context);
    }

    @NonNull
    @Override
    public Result doWork() {
        Context app = getApplicationContext();
        if (!BackgroundLocationService.isStartRequested(app)) {
            cancel(app);
            return Result.success();
        }
        int action = decide(BackgroundLocationService.hasPendingResume(app),
            BackgroundLocationService.isLocationEnabled(app),
            BackgroundLocationService.hasBackgroundLocationPermission(app),
            backgroundStartAllowed(app));
        if (action == RESTART) {
            try {
                BackgroundLocationService.start(app);
                BackgroundLocationService.recordEvent(app, "watchdog_restart");
                return Result.success();
            } catch (RuntimeException denied) {
                BackgroundLocationService.recordEvent(app, "watchdog_start_denied");
                action = NOTIFY;
            }
        }
        if (action == NOTIFY) notifyThrottled(app);
        return Result.success();
    }

    private static void notifyThrottled(Context app) {
        SharedPreferences preferences = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        long now = System.currentTimeMillis();
        if (!shouldNotify(preferences.getLong(NOTIFIED_AT, 0), now)) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            && app.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return;
        BackgroundLocationService.notifyResumeRequired(app);
        BackgroundLocationService.recordEvent(app, "watchdog_notified");
        preferences.edit().putLong(NOTIFIED_AT, now).apply();
    }
}
