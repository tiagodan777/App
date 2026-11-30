package com.margot.app;

import android.Manifest;
import com.google.android.gms.common.GoogleApiAvailability;
import com.google.android.gms.common.ConnectionResult;
import com.google.android.gms.location.FusedLocationProviderClient;
import com.google.android.gms.location.LocationServices;
import com.google.android.gms.location.LocationRequest;
import com.google.android.gms.location.LocationCallback;
import com.google.android.gms.location.LocationResult;
import com.google.android.gms.location.Priority;
import com.getcapacitor.JSObject;
import java.util.HashMap;
import java.util.Iterator;
import java.util.Map;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.BroadcastReceiver;
import android.content.IntentFilter;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.hardware.Sensor;
import android.hardware.SensorManager;
import android.hardware.TriggerEvent;
import android.hardware.TriggerEventListener;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import java.io.IOException;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Pattern;
import org.json.JSONException;
import org.json.JSONObject;

public final class BackgroundLocationService extends Service implements LocationListener {
    public static final String ACTION_AUTHORIZATION_EXPIRED = "com.margot.app.backgroundlocation.AUTHORIZATION_EXPIRED";

    private static final String PREFS = "margot_background_location";
    private static final String TOKEN = "token";
    private static final String MEMBER_ID = "member_id";
    private static final String COLLECTION_SUSPENDED = "collection_suspended";
    private static final String VISIBLE = "visible";
    private static final String PERMISSION_REQUESTED = "permission_requested";
    private static final String START_REQUESTED = "start_requested";
    private static final String APP_IN_BACKGROUND = "app_in_background";
    private static final String LAST_EVENT = "last_event";
    private static final String LAST_EVENT_AT = "last_event_at";

    private static final String ENDPOINT = "https://margot-app.com/background-location-update/";
    private static final String CHANNEL_ID = "margot_background_location";
    private static final int NOTIFICATION_ID = 41027;

    private static final String POLICY = "location_policy_v1";
    private static volatile BackgroundLocationService instance;
    private LocationPolicy policy = new LocationPolicy();
    private FusedLocationProviderClient fused;
    private boolean fusedRegistered;
    private double registeredRequestMs;
    private TransportPhasePolicy transportPhase = new TransportPhasePolicy();
    private volatile boolean destroyed;
    private LocationAcquisitionPolicy acquisition = new LocationAcquisitionPolicy(SystemClock.elapsedRealtime());
    private LocationAcquisitionRecovery recovery = new LocationAcquisitionRecovery(SystemClock.elapsedRealtime());
    private SensorManager sensorManager;
    private Sensor motionSensor;
    private boolean motionArmed;
    private boolean providerReceiverRegistered;
    private android.net.ConnectivityManager connectivity;
    private boolean networkCallbackRegistered;
    // Wi-Fi <-> mobile data, or back from no signal: resend now instead of waiting up to 2 min of backoff.
    private final android.net.ConnectivityManager.NetworkCallback networkEvents =
        new android.net.ConnectivityManager.NetworkCallback() {
            @Override public void onAvailable(android.net.Network network) {
                mainHandler.post(() -> {
                    if (destroyed || !running || sending || lastUsableLocation == null || !canRun(BackgroundLocationService.this)) return;
                    policy.networkRestored();
                    mainHandler.removeCallbacks(retry);
                    sendLocation(new Location(lastUsableLocation));
                });
            }
        };
    private final BroadcastReceiver providerEvents = new BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) {
            if (destroyed || !running) return;
            if (!hasTrackingConsent(context)) { stopUnavailable(); return; }
            String action = intent == null ? null : intent.getAction();
            if (PowerManager.ACTION_DEVICE_IDLE_MODE_CHANGED.equals(action)
                || PowerManager.ACTION_POWER_SAVE_MODE_CHANGED.equals(action)) {
                // Only an existing foreground service recovers here. This is not an
                // exemption permitting a new service to start from the background.
                PowerManager power = (PowerManager) getSystemService(Context.POWER_SERVICE);
                boolean exiting = power != null && (PowerManager.ACTION_DEVICE_IDLE_MODE_CHANGED.equals(action)
                    ? !power.isDeviceIdleMode() : !power.isPowerSaveMode());
                if (exiting && !isDeviceIdle()) {
                    recovery.received(SystemClock.elapsedRealtime());
                    transportPhase.recovered();
                    refreshAcquisition(true);
                }
                return;
            }
            if (isLocationEnabled(context)) { transportPhase.recovered(); refreshAcquisition(true); }
            else { removeLocationUpdates(); disarmMotion(); }
        }
    };
    private final TriggerEventListener motionListener = new TriggerEventListener() {
        @Override public void onTrigger(TriggerEvent event) {
            mainHandler.post(() -> {
                motionArmed = false;
                if (destroyed || !canRun(BackgroundLocationService.this)) return;
                acquisition.motion(SystemClock.elapsedRealtime());
                policy.motionDetected();
                transportPhase.recovered();
                refreshAcquisition(true);
            });
        }
    };
    private final LocationCallback burstCallback = new LocationCallback() {
        @Override public void onLocationResult(LocationResult result) {
            for (Location location : result.getLocations()) onLocationChanged(location);
        }
    };
    private final Runnable stopFallbackBurst = () -> {
        if (!destroyed && acquisition.quiet && !fusedRegistered) {
            removeLocationUpdates();
            try { registerFallback(); } catch (RuntimeException error) { stopUnavailable(); }
        }
    };
    private final Runnable acquisitionTick = new Runnable() {
        @Override public void run() {
            if (destroyed || !running) return;
            refreshAcquisition(false);
            if (destroyed || !running) return;
            long now = SystemClock.elapsedRealtime();
            boolean awake = !isDeviceIdle();
            if (recovery.shouldRecover(now, awake && canRun(BackgroundLocationService.this)
                    && acquisition.allowsRecovery(now, policy.stationarySendMs))) {
                transportPhase.recovered();
                refreshAcquisition(true);
            }
            if (destroyed || !running) return;
            // No periodic GPS bursts while still: coarse fixes confirm presence (stillHereConfirmation).
            // Only when even those are missing (e.g. Wi-Fi off, cell-only), one bounded fallback burst.
            if (awake && acquisition.needsFallbackBurst(now, policy.stationarySendMs)) requestPrecisionBurst();
            if (presence.isStationary() && presenceConfirmed && !sending && !presencePending
                && now - lastPresenceRenewAt >= (lowBattery() ? PRESENCE_RENEW_LOW_BATTERY_MS : PRESENCE_RENEW_MS)) {
                lastPresenceRenewAt = now;
                renewPresence();
            }
            mainHandler.postDelayed(this, 30_000);
        }
    };
    private String ownerToken = "";
    private String ownerMemberId = "";
    private long ownerSelectedAtNanos;
    private volatile int generation;
    private int registrationGeneration;
    private final LocationCallback fusedCallback = new LocationCallback() {
        @Override public void onLocationResult(LocationResult result) {
            for (Location location : result.getLocations()) onLocationChanged(location);
        }
    };

    private static final Pattern TOKEN_PATTERN = Pattern.compile("^[A-Fa-f0-9]{64}$");
    static final float STILL_HERE_MAX_COARSE_ACCURACY = 500f;
    static final float STILL_HERE_MAX_DISTANCE_METRES = 150f;
    static final long STILL_HERE_MAX_PRECISE_AGE_MS = 30 * 60_000L;

    private static final ExecutorService NETWORK = Executors.newSingleThreadExecutor(runnable -> {
        Thread thread = new Thread(runnable, "MargotBackgroundLocation");
        thread.setDaemon(true);
        return thread;
    });

    private static volatile boolean running;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private LocationManager locationManager;
    private boolean updatesRegistered;
    private boolean sending;
    private Location lastUsableLocation;
    private long lastGenuinePreciseAt;
    // Presença "parado" (ver PresenceDetector / LocationPresence no servidor).
    static final long PRESENCE_RENEW_MS = 10 * 60_000L, PRESENCE_RENEW_LOW_BATTERY_MS = 5 * 60_000L;
    static final int LOW_BATTERY = 15;
    private final PresenceDetector presence = new PresenceDetector();
    private boolean presencePending, forceNextSend, sendingPresenceSample;
    // Stationary is only trusted after the server answered presence = "stationary"; until then
    // (or if it never does) uploads continue as before, so nobody vanishes after 10 min.
    private boolean presenceConfirmed;
    private long presenceUnsupportedUntil;
    static final long PRESENCE_UNSUPPORTED_PAUSE_MS = 30 * 60_000L;
    private long lastPresenceRenewAt;
    private final Runnable presenceSampleRetry = () -> sendPresenceSample();
    private final Runnable retry = () -> {
        if (!destroyed && canRun(this) && lastUsableLocation != null && !sending) {
            sendLocation(new Location(lastUsableLocation));
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
        restorePolicy();
        locationManager = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        sensorManager = (SensorManager) getSystemService(Context.SENSOR_SERVICE);
        if (sensorManager != null) motionSensor = sensorManager.getDefaultSensor(Sensor.TYPE_SIGNIFICANT_MOTION);
        IntentFilter providerFilter = new IntentFilter(LocationManager.MODE_CHANGED_ACTION);
        providerFilter.addAction(LocationManager.PROVIDERS_CHANGED_ACTION);
        providerFilter.addAction(PowerManager.ACTION_DEVICE_IDLE_MODE_CHANGED);
        providerFilter.addAction(PowerManager.ACTION_POWER_SAVE_MODE_CHANGED);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(providerEvents, providerFilter, Context.RECEIVER_NOT_EXPORTED);
        } else {
            registerReceiver(providerEvents, providerFilter);
        }
        providerReceiverRegistered = true;
        connectivity = (android.net.ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
        try {
            if (connectivity != null) { connectivity.registerDefaultNetworkCallback(networkEvents); networkCallbackRegistered = true; }
        } catch (RuntimeException unavailable) { networkCallbackRegistered = false; }
        createNotificationChannel(this);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (!isStartRequested(this) || !canRun(this)) {
            stopUnavailable();
            return START_NOT_STICKY;
        }

        try {
            startAsForeground();
            String token = readToken(this);
            String memberId = readMemberId(this);
            if (!token.equals(ownerToken) || !memberId.equals(ownerMemberId)) {
                resetOwner(token, memberId);
            }
            registerLocationUpdates();
            running = true;
            LocationWatchdogWorker.serviceRunning(this);
            mainHandler.removeCallbacks(acquisitionTick);
            mainHandler.post(acquisitionTick);
            return START_STICKY;
        } catch (SecurityException | IllegalStateException exception) {
            stopUnavailable();
            return START_NOT_STICKY;
        }
    }

    @Override
    public void onDestroy() {
        destroyed = true;
        generation++;
        mainHandler.removeCallbacks(retry);
        mainHandler.removeCallbacks(acquisitionTick);
        mainHandler.removeCallbacks(stopFallbackBurst);
        disarmMotion();
        if (providerReceiverRegistered) {
            unregisterReceiver(providerEvents);
            providerReceiverRegistered = false;
        }
        if (networkCallbackRegistered && connectivity != null) {
            try { connectivity.unregisterNetworkCallback(networkEvents); } catch (RuntimeException ignored) { }
            networkCallbackRegistered = false;
        }
        if (instance == this) instance = null;
        removeLocationUpdates();
        running = false;
        stopForeground(STOP_FOREGROUND_REMOVE);
        cancelNotification(this);
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onLocationChanged(Location location) {
        Location confirmed = stillHereConfirmation(location);
        if (confirmed != null) location = confirmed;
        final boolean genuine = confirmed == null;
        if (destroyed || !ownsCurrentSession() || !canRun(this) || !usable(location)
            || location.getElapsedRealtimeNanos() < ownerSelectedAtNanos) return;
        if (!policy.observe(fix(location),System.currentTimeMillis(),SystemClock.elapsedRealtime())) return;
        recovery.received(SystemClock.elapsedRealtime());
        boolean wasQuiet = acquisition.quiet;
        acquisition.observe(fix(location), SystemClock.elapsedRealtime());
        lastUsableLocation = new Location(location);
        if (genuine) lastGenuinePreciseAt = location.getTime();
        transportPhase.observe(fix(location),System.currentTimeMillis(),SystemClock.elapsedRealtime(),
            policy.transportAlignment && policy.androidRequestMs==TransportPhasePolicy.BASE_INTERVAL_MS
                && fusedRegistered && hasFineLocationPermission(this) && !acquisition.quiet);
        refreshAcquisition(wasQuiet != acquisition.quiet);
        int presenceEvent = presence.isStationary() || SystemClock.elapsedRealtime() >= presenceUnsupportedUntil
            ? presence.observe(fix(location)) : PresenceDetector.NONE;
        if (presenceEvent == PresenceDetector.BECAME_STATIONARY) {
            presenceConfirmed = false;
            lastPresenceRenewAt = SystemClock.elapsedRealtime();
            recordEvent(this, "presence_stationary");
            presencePending = true;
            sendPresenceSample();
            return;
        }
        if (presenceEvent == PresenceDetector.BECAME_MOVING) {
            leaveStationary("presence_moving_fix");
            forceNextSend = true;
        }
        // Confirmed stationary: the server keeps the presence; ordinary fixes are not uploaded (renewals are).
        if (!sending && !(presence.isStationary() && presenceConfirmed)) sendLocation(new Location(location));
    }

    /** One upload with presence "stationary": the anchor coordinates with the current time. */
    private void sendPresenceSample() {
        mainHandler.removeCallbacks(presenceSampleRetry);
        LocationPolicy.Fix anchor = presence.anchor();
        if (!presencePending || destroyed || !running || anchor == null || !presence.isStationary()) {
            presencePending = false;
            return;
        }
        if (sending) return; // finishSend retries.
        Location sample = new Location("margot-presence");
        sample.setLatitude(anchor.latitude);
        sample.setLongitude(anchor.longitude);
        sample.setAccuracy((float) anchor.accuracy);
        sample.setSpeed(0f);
        sample.setTime(System.currentTimeMillis());
        sample.setElapsedRealtimeNanos(SystemClock.elapsedRealtimeNanos());
        if (!policy.shouldSend(fix(sample), System.currentTimeMillis(), SystemClock.elapsedRealtime(), true)) {
            mainHandler.postDelayed(presenceSampleRetry, 6_000);
            return;
        }
        forceNextSend = true;
        sendLocation(sample);
        if (!sending) mainHandler.postDelayed(presenceSampleRetry, 6_000);
    }

    private void confirmPresence() {
        LocationPolicy.Fix anchor = presence.anchor();
        if (presenceConfirmed || anchor == null || !presence.isStationary()) return;
        presenceConfirmed = true;
        lastPresenceRenewAt = SystemClock.elapsedRealtime();
        PresenceGeofence.arm(this, anchor.latitude, anchor.longitude);
        recordEvent(this, "presence_confirmed");
    }

    /** The server did not keep the stationary presence: keep uploading as before for a while. */
    private void presenceNotKept() {
        if (!presence.isStationary() || presenceConfirmed) return;
        presenceUnsupportedUntil = SystemClock.elapsedRealtime() + PRESENCE_UNSUPPORTED_PAUSE_MS;
        presence.forceMoving();
        presencePending = false;
        PresenceGeofence.disarm(this);
        recordEvent(this, "presence_not_kept");
    }

    private void leaveStationary(String reason) {
        boolean was = presence.forceMoving();
        presenceConfirmed = false;
        presencePending = false;
        mainHandler.removeCallbacks(presenceSampleRetry);
        PresenceGeofence.disarm(this);
        if (!was) return;
        recordEvent(this, reason);
        long now = SystemClock.elapsedRealtime();
        acquisition.motion(now);
        policy.motionDetected();
        refreshAcquisition(true);
    }

    private JSONObject presencePayload() throws JSONException {
        JSONObject value = new JSONObject();
        if (!presence.isStationary()) return value.put("mode", "moving");
        // The server shortens/drops the stationary validity for a phone about to die.
        return value.put("mode", "stationary").put("radius_m", (int) PresenceGeofence.RADIUS_METRES)
            .put("ttl_s", PresenceGeofence.ttlSeconds(PresenceGeofence.possible(this)))
            .put("battery", batteryLevel()).put("charging", charging());
    }

    private int batteryLevel() {
        android.os.BatteryManager battery = (android.os.BatteryManager) getSystemService(Context.BATTERY_SERVICE);
        int level = battery == null ? -1 : battery.getIntProperty(android.os.BatteryManager.BATTERY_PROPERTY_CAPACITY);
        return level >= 0 && level <= 100 ? level : -1;
    }

    private boolean charging() {
        android.os.BatteryManager battery = (android.os.BatteryManager) getSystemService(Context.BATTERY_SERVICE);
        return battery != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && battery.isCharging();
    }

    private boolean lowBattery() {
        int level = batteryLevel();
        return level >= 0 && level <= LOW_BATTERY && !charging();
    }

    /** Renew the stationary presence without GPS while the service is alive. */
    private void renewPresence() {
        String token = readToken(this);
        if (!isValidToken(token) || !canRun(this)) return;
        JSONObject body = new JSONObject();
        try {
            body.put("presence_only", true).put("presence", presencePayload()).put("active", true)
                .put("visible", true).put("app_state", isAppInBackground(this) ? "background" : "foreground");
        } catch (JSONException exception) { return; }
        final int requestGeneration = generation;
        NETWORK.execute(() -> {
            LocationUploadResult response = post(token, body);
            mainHandler.post(() -> {
                if (destroyed || requestGeneration != generation) return;
                if (response.authorizationExpired) { expireAuthorization(this, token); stopSelf(); return; }
                android.util.Log.i("MargotLocation", "LOCATION_PRESENCE renew " + (response.accepted ? "ok" : "not accepted"));
                // Not renewed (e.g. a newer fix elsewhere): measure again and re-detect.
                if (response.status >= 200 && response.status <= 299 && !response.accepted && !response.retryable) {
                    leaveStationary("presence_renew_rejected");
                }
            });
        });
    }

    /** Geofence exit while the service runs. @return false when there is no running service. */
    static boolean onGeofenceExit() {
        BackgroundLocationService service = instance;
        if (service == null || !running || service.destroyed) return false;
        service.mainHandler.post(() -> {
            if (service.destroyed) return;
            service.leaveStationary("geofence_exit");
            service.forceNextSend = true;
            Context app = service.getApplicationContext();
            NETWORK.execute(() -> sendPresenceMoving(app));
        });
        return true;
    }

    /** Clears the server's "stationary" presence (blocking: call off the main thread). */
    static void sendPresenceMoving(Context context) {
        String token = readToken(context);
        if (!isValidToken(token)) return;
        JSONObject body = new JSONObject();
        try {
            body.put("presence_only", true).put("presence", new JSONObject().put("mode", "moving"))
                .put("active", true).put("visible", true).put("app_state", "background");
        } catch (JSONException exception) { return; }
        post(token, body);
    }

    /*
     * Indoors, a stationary phone often only gets Wi-Fi/cell fixes worse than 100 m, which the
     * policy (and the server) reject. Those were silently dropped, so a member sitting still
     * stopped uploading and vanished after 10 min. When we already believe the member is still
     * and a fresh coarse fix agrees with the last precise one, report "still here": the last
     * precise coordinates and accuracy with the coarse fix's capture time.
     */
    private Location stillHereConfirmation(Location coarse) {
        Location precise = lastUsableLocation;
        if (coarse == null || precise == null || !coarse.hasAccuracy()) return null;
        if (!confirmsStillHere(coarse.getAccuracy(), coarse.getTime(), coarse.getElapsedRealtimeNanos(),
            SystemClock.elapsedRealtimeNanos(), precise.getTime(), lastGenuinePreciseAt,
            precise.distanceTo(coarse), acquisition.quiet || policy.stationary)) return null;
        Location still = new Location(precise);
        still.setTime(coarse.getTime());
        still.setElapsedRealtimeNanos(coarse.getElapsedRealtimeNanos());
        still.setSpeed(0f);
        return still;
    }

    /** Pure decision for stillHereConfirmation (unit tested). Times: wall ms; elapsed: ns. */
    static boolean confirmsStillHere(float coarseAccuracy, long coarseTime, long coarseElapsedNanos,
                                     long nowElapsedNanos, long preciseTime, long genuinePreciseAt,
                                     float distanceMetres, boolean believedStill) {
        if (!believedStill || coarseAccuracy <= LocationPolicy.MAX_ACCURACY
            || coarseAccuracy > STILL_HERE_MAX_COARSE_ACCURACY) return false;
        long ageNanos = nowElapsedNanos - coarseElapsedNanos;
        if (coarseElapsedNanos <= 0 || ageNanos < 0 || ageNanos > 90_000_000_000L) return false;
        if (genuinePreciseAt <= 0 || coarseTime <= preciseTime
            || coarseTime - genuinePreciseAt > STILL_HERE_MAX_PRECISE_AGE_MS) return false;
        return distanceMetres <= STILL_HERE_MAX_DISTANCE_METRES;
    }

    @Override
    public void onProviderDisabled(String provider) {
        if (!isLocationEnabled(this)) { removeLocationUpdates(); disarmMotion(); }
        else if (!fusedRegistered) {
            removeLocationUpdates();
            try { registerFallback(); } catch (RuntimeException unavailable) { stopUnavailable(); }
        }
    }

    @Override
    public void onProviderEnabled(String provider) {
        if (!fusedRegistered && !destroyed && canRun(this)) {
            removeLocationUpdates();
            try { registerFallback(); } catch (RuntimeException unavailable) { stopUnavailable(); }
        }
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onStatusChanged(String provider, int status, Bundle extras) {
        // Necessário para compatibilidade com as versões Android mais antigas.
    }

    public static void start(Context context) {
        Context app = context.getApplicationContext();
        setStartRequested(app, true);
        LocationWatchdogWorker.schedule(app);
        Intent intent = new Intent(app, BackgroundLocationService.class);

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                app.startForegroundService(intent);
            } else {
                app.startService(intent);
            }
        } catch (RuntimeException exception) {
            throw exception;
        }
    }

    public static void stop(Context context) {
        Context app = context.getApplicationContext();
        setStartRequested(app, false);
        LocationWatchdogWorker.cancel(app);
        BackgroundLocationService service = instance;
        if (service != null) service.stopUnavailable();
        app.stopService(new Intent(app, BackgroundLocationService.class));
        cancelNotification(app);
    }

    public static boolean isStartRequested(Context context) {
        return preferences(context).getBoolean(START_REQUESTED, false);
    }

    public static boolean hasBackgroundLocationPermission(Context context) {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.Q
            || context.checkSelfPermission(Manifest.permission.ACCESS_BACKGROUND_LOCATION)
                == PackageManager.PERMISSION_GRANTED;
    }

    public static boolean hasPendingResume(Context context) {
        return !running && isStartRequested(context) && hasTrackingConsent(context);
    }

    public static boolean shouldResume(Context context) {
        return hasPendingResume(context) && isLocationEnabled(context);
    }

    public static boolean isRunningOrRequested(Context context) {
        return running;
    }

    public static boolean isValidToken(String token) {
        return token != null && TOKEN_PATTERN.matcher(token).matches();
    }

    public static void saveOwner(Context context, String token, String memberId) {
        String normalizedMemberId = memberId == null ? "" : memberId.trim();
        BackgroundLocationService service = instance;
        if (service != null && (!token.equals(service.ownerToken)
            || !normalizedMemberId.equals(service.ownerMemberId))) {
            // Invalidate the old cache and queued uploads before publishing new credentials.
            service.resetOwner(token, normalizedMemberId);
        }
        SharedPreferences.Editor editor = preferences(context).edit().putString(TOKEN, token)
            .putBoolean(COLLECTION_SUSPENDED, false);
        if (memberId == null || memberId.trim().isEmpty()) editor.remove(MEMBER_ID);
        else editor.putString(MEMBER_ID, memberId.trim());
        editor.apply();
    }

    public static boolean isCollectionSuspended(Context context) {
        return preferences(context).getBoolean(COLLECTION_SUSPENDED, false);
    }

    public static String readMemberId(Context context) {
        return preferences(context).getString(MEMBER_ID, "");
    }

    public static String readToken(Context context) {
        return preferences(context).getString(TOKEN, "");
    }

    public static void clearToken(Context context) {
        BackgroundLocationService service = instance;
        if (service != null) service.resetOwner("", "");
        preferences(context).edit().remove(TOKEN).remove(MEMBER_ID).remove(COLLECTION_SUSPENDED).apply();
    }

    public static void setVisible(Context context, boolean visible) {
        preferences(context).edit().putBoolean(VISIBLE, visible).apply();
    }

    public static boolean isVisible(Context context) {
        return preferences(context).getBoolean(VISIBLE, true);
    }

    public static void setAppInBackground(Context context, boolean background) {
        preferences(context).edit().putBoolean(APP_IN_BACKGROUND, background).apply();
        BackgroundLocationService service = instance;
        if (service != null) service.mainHandler.post(() -> service.refreshAcquisition(false));
    }

    public static boolean isAppInBackground(Context context) {
        return preferences(context).getBoolean(APP_IN_BACKGROUND, false);
    }

    public static void sendAppState(Context context, boolean background) {
        Context app = context.getApplicationContext();
        String token = readToken(app);

        if (!isValidToken(token)) {
            return;
        }

        JSONObject body = new JSONObject();

        try {
            body.put("state_only", true);
            body.put("app_state", background ? "background" : "foreground");
            body.put("timestamp", timestamp(new Date()));
            body.put("device", deviceStatus(app));
        } catch (JSONException exception) {
            return;
        }

        NETWORK.execute(() -> {
            LocationUploadResult response = post(token, body);

            if (response.authorizationExpired) {
                expireAuthorization(app, token);
            }
        });
    }

    /** Diagnostics only (no coordinates or tokens): why a member may stop appearing. */
    static JSONObject deviceStatus(Context context) throws JSONException {
        JSONObject device = new JSONObject();
        device.put("platform", "android");
        try {
            android.content.pm.PackageInfo info = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
            device.put("app_version", String.valueOf(info.versionName));
            device.put("app_build", String.valueOf(Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                ? info.getLongVersionCode() : info.versionCode));
        } catch (PackageManager.NameNotFoundException ignored) { }
        device.put("os_version", "android-" + Build.VERSION.SDK_INT);
        device.put("manufacturer", Build.MANUFACTURER);
        device.put("model", Build.MODEL);
        device.put("permission", hasFineLocationPermission(context) ? "precise"
            : hasLocationPermission(context) ? "approximate" : "none");
        device.put("background_permission", hasBackgroundLocationPermission(context));
        device.put("precise", hasFineLocationPermission(context));
        device.put("battery_optimization_exempt", LocationWatchdogWorker.batteryOptimizationExempt(context));
        PowerManager power = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
        device.put("power_save", power != null && power.isPowerSaveMode());
        device.put("service_running", running);
        device.put("start_requested", isStartRequested(context));
        NotificationManager notifications = context.getSystemService(NotificationManager.class);
        device.put("notifications_enabled", notifications != null && notifications.areNotificationsEnabled());
        device.put("last_event", lastEvent(context));
        device.put("last_event_at", lastEventAt(context));
        return device;
    }

    public static void setPermissionRequested(Context context, boolean requested) {
        preferences(context).edit().putBoolean(PERMISSION_REQUESTED, requested).apply();
    }

    public static boolean wasPermissionRequested(Context context) {
        return preferences(context).getBoolean(PERMISSION_REQUESTED, false);
    }

    public static boolean hasLocationPermission(Context context) {
        return hasFineLocationPermission(context)
            || context.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION)
            == PackageManager.PERMISSION_GRANTED;
    }

    public static boolean hasFineLocationPermission(Context context) {
        return context.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)
            == PackageManager.PERMISSION_GRANTED;
    }

    public static boolean isLocationEnabled(Context context) {
        LocationManager manager = (LocationManager) context.getSystemService(Context.LOCATION_SERVICE);

        if (manager == null) {
            return false;
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            return manager.isLocationEnabled();
        }

        try {
            return manager.isProviderEnabled(LocationManager.GPS_PROVIDER)
                || manager.isProviderEnabled(LocationManager.NETWORK_PROVIDER);
        } catch (RuntimeException exception) {
            return false;
        }
    }

    public static void sendPresence(Context context, String token, boolean active, boolean visible) {
        if (!isValidToken(token)) {
            return;
        }

        Context app = context.getApplicationContext();
        JSONObject body = new JSONObject();

        try {
            body.put("active", active);
            body.put("visible", visible);
            body.put("app_state", isAppInBackground(app) ? "background" : "foreground");
            body.put("timestamp", timestamp(new Date()));
        } catch (JSONException exception) {
            return;
        }

        NETWORK.execute(() -> {
            LocationUploadResult response = post(token, body);

            if (response.authorizationExpired) {
                expireAuthorization(app, token);
            }
        });
    }

    public static Map<String, Double> parsePolicy(JSONObject object) {
        Map<String, Double> values = new HashMap<>();
        if (object == null) return values;
        Iterator<String> keys = object.keys();
        while (keys.hasNext()) {
            String key = keys.next(); Object value = object.opt(key);
            if (!(value instanceof Number)) return new HashMap<>();
            values.put(key,((Number)value).doubleValue());
        }
        return values;
    }

    public static boolean configure(Context context, JSONObject object) {
        Map<String,Double> values = parsePolicy(object);
        LocationPolicy validation = new LocationPolicy();
        if (!validation.configure(values)) return false;
        preferences(context).edit().putString(POLICY,object.toString()).apply();
        BackgroundLocationService service = instance;
        if (service != null) {
            double previous = service.desiredRequestInterval();
            boolean previousAlignment = service.policy.transportAlignment;
            service.policy.configure(values);
            if (!service.policy.transportAlignment || service.policy.androidRequestMs!=TransportPhasePolicy.BASE_INTERVAL_MS)
                service.transportPhase.reset();
            if ((previous != service.desiredRequestInterval()
                || previousAlignment != service.policy.transportAlignment) && running) {
                service.removeLocationUpdates();
                try { service.registerLocationUpdates(); } catch (RuntimeException error) { service.stopUnavailable(); }
            }
        }
        return true;
    }

    private void restorePolicy() {
        try { policy.configure(parsePolicy(new JSONObject(preferences(this).getString(POLICY,"{}")))); }
        catch (JSONException ignored) { }
    }

    public static JSObject cachedLocation() {
        JSObject result = new JSObject(); result.put("available",false);
        BackgroundLocationService service = instance;
        if (service == null || !running || !service.ownsCurrentSession() || !canRun(service)) return result;
        Location l = service.lastUsableLocation;
        if (!usable(l) || System.currentTimeMillis()-l.getTime()>10_000) return result;
        JSObject coords = new JSObject();
        coords.put("latitude",l.getLatitude()); coords.put("longitude",l.getLongitude());
        coords.put("accuracy",l.getAccuracy()); result.put("coords",coords);
        result.put("available",true); result.put("timestamp",l.getTime()); return result;
    }

    public static JSObject diagnostics() {
        JSObject result = new JSObject(); result.put("policy_version",LocationPolicy.VERSION);
        BackgroundLocationService service = instance;
        if (service == null) { result.put("mode","stopped"); return result; }
        LocationPolicy p = service.policy;
        result.put("mode",p.stationary?"stationary":"moving_or_unknown");
        result.put("locations_received",p.received); result.put("locations_rejected",p.rejected);
        result.put("upload_attempts",p.attempts); result.put("upload_successes",p.successes);
        result.put("upload_failures",p.failures); result.put("moving_send_seconds",p.movingSendMs/1000);
        result.put("stationary_send_seconds",p.stationarySendMs/1000);
        if (p.latest != null) result.put("last_capture_age_seconds",Math.max(0,(System.currentTimeMillis()-p.latest.capturedAt)/1000));
        if (p.lastSent != null) result.put("last_acknowledged_capture_ms",p.lastSent.capturedAt);
        result.put("provider",service.fusedRegistered?"fused":"platform");
        result.put("acquisition_mode",service.acquisition.quiet?"balanced_with_bursts":"high_accuracy");
        result.put("motion_sensor_available",service.motionSensor != null);
        result.put("acquisition_recoveries",service.recovery.recoveries);
        result.put("transport_alignment_enabled",p.transportAlignment);
        result.put("transport_send_seconds",LocationPolicy.TRANSPORT_SEND_MS/1000);
        result.put("transport",p.inTransport(p.latest,System.currentTimeMillis()));
        result.put("request_interval_seconds",service.registeredRequestMs/1000);
        result.put("transport_phase_version",1);
        result.put("transport_capture_period_seconds",TransportPhasePolicy.PERIOD_MS/1000);
        result.put("transport_phase_active",service.transportPhase.active);
        result.put("transport_phase_adjustments",service.transportPhase.adjustments);
        result.put("transport_phase_misses",service.transportPhase.misses);
        result.put("transport_aligned_captures",service.transportPhase.alignedCaptures);
        result.put("presence_stationary",service.presence.isStationary());
        result.put("presence_confirmed",service.presenceConfirmed);
        return result;
    }

    private static boolean hasTrackingConsent(Context context) {
        return isVisible(context) && !isCollectionSuspended(context)
            && hasLocationPermission(context) && isValidToken(readToken(context));
    }

    private static boolean canRun(Context context) {
        return hasTrackingConsent(context) && isLocationEnabled(context);
    }

    private void startAsForeground() {
        Notification notification = buildNotification();

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
        } else {
            startForeground(NOTIFICATION_ID, notification);
        }
    }

    private static void createNotificationChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return;
        }

        NotificationManager manager = context.getSystemService(NotificationManager.class);

        if (manager == null) {
            return;
        }

        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID, context.getString(R.string.background_location_channel_name), NotificationManager.IMPORTANCE_LOW);
        channel.setDescription(context.getString(R.string.background_location_channel_description));
        channel.enableVibration(false);
        channel.setSound(null, null);
        channel.setShowBadge(false);
        channel.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        manager.createNotificationChannel(channel);
    }

    public static void notifyResumeRequired(Context context) {
        if (!hasPendingResume(context)) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            && context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null || !manager.areNotificationsEnabled()) return;
        createNotificationChannel(context);
        Intent openApp = new Intent(context, MainActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent action = PendingIntent.getActivity(context, 0, openApp,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            ? new Notification.Builder(context, CHANNEL_ID)
            : new Notification.Builder(context).setPriority(Notification.PRIORITY_LOW);
        String text = context.getString(R.string.background_location_resume_text);
        Notification notification = builder.setSmallIcon(android.R.drawable.ic_menu_mylocation)
            .setContentTitle(context.getString(R.string.background_location_resume_title))
            .setContentText(text).setStyle(new Notification.BigTextStyle().bigText(text))
            .setContentIntent(action).setAutoCancel(true).setOnlyAlertOnce(true)
            .setShowWhen(false).setVisibility(Notification.VISIBILITY_PRIVATE).build();
        try {
            // A tap opens the activity directly; it may then start the location service legally.
            manager.notify(NOTIFICATION_ID, notification);
        } catch (SecurityException denied) {
            // Notification permission can change between checking it and posting.
        }
    }

    private Notification buildNotification() {
        Intent openApp = new Intent(this, MainActivity.class);
        openApp.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);

        PendingIntent contentIntent = PendingIntent.getActivity(
            this, 0, openApp, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Notification.Builder builder;

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            builder = new Notification.Builder(this, CHANNEL_ID);
        } else {
            builder = new Notification.Builder(this).setPriority(Notification.PRIORITY_LOW);
        }

        return builder.setSmallIcon(android.R.drawable.ic_menu_mylocation)
            .setContentTitle(getString(R.string.background_location_notification_title))
            .setContentText(getString(R.string.background_location_notification_text))
            .setContentIntent(contentIntent)
            .setCategory(Notification.CATEGORY_SERVICE)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setVisibility(Notification.VISIBILITY_PRIVATE)
            .build();
    }

    private double desiredRequestInterval() {
        if (acquisition.quiet) return policy.stationarySendMs;
        return transportPhase.active ? Math.max(policy.androidRequestMs,transportPhase.requestMs)
            : policy.requestInterval(System.currentTimeMillis());
    }

    private void registerLocationUpdates() {
        if (updatesRegistered || destroyed) return;
        if (GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(this) == ConnectionResult.SUCCESS) {
            fused = LocationServices.getFusedLocationProviderClient(this);
            registerFusedRequest(desiredRequestInterval());
            return;
        }
        transportPhase.reset();
        registerFallback();
    }

    private void registerFusedRequest(double interval) {
        registeredRequestMs = Math.max(policy.androidRequestMs,interval);
        LocationRequest request = new LocationRequest.Builder(acquisition.quiet
            ? Priority.PRIORITY_BALANCED_POWER_ACCURACY : Priority.PRIORITY_HIGH_ACCURACY,
            (long)registeredRequestMs)
            .setMinUpdateIntervalMillis((long)registeredRequestMs)
            .setMinUpdateDistanceMeters(0).setMaxUpdateDelayMillis(0)
            .setMaxUpdateAgeMillis(10_000).setWaitForAccurateLocation(true).build();
        updatesRegistered = true;
        fusedRegistered = true;
        int registration = ++registrationGeneration;
        try {
            // The same callback replaces its request. Phase correction changes
            // only the interval; no explicit remove/re-add or extra listener is used.
            fused.requestLocationUpdates(request,fusedCallback,Looper.getMainLooper())
                .addOnFailureListener(error -> mainHandler.post(() -> {
                    if (destroyed || registration != registrationGeneration || !fusedRegistered) return;
                    removeLocationUpdates();
                    transportPhase.fail(SystemClock.elapsedRealtime());
                    try { registerFallback(); } catch (RuntimeException unavailable) { stopUnavailable(); }
                }));
        } catch (SecurityException denied) {
            removeLocationUpdates();
            throw denied;
        }
    }

    private void registerFallback() {
        if (locationManager == null || destroyed) return;
        transportPhase.reset();
        registeredRequestMs = desiredRequestInterval();
        // Without Google Play Services preserve GPS + network coverage, including indoors.
        // The normal fused path uses one request and lets Android combine the sources.
        boolean registered = registerProvider(LocationManager.NETWORK_PROVIDER);
        if ((!acquisition.quiet || !registered) && hasFineLocationPermission(this)) {
            registered = registerProvider(LocationManager.GPS_PROVIDER) || registered;
        }
        // A provider can be temporarily unavailable even while location is enabled.
        // Keep the existing service so provider events and bounded recovery can retry.
        if (!registered) return;
        updatesRegistered = true;
        Location cached = newestLastKnownLocation();
        if (cached != null) onLocationChanged(cached);
    }

    private boolean registerProvider(String provider) {
        try {
            if (!locationManager.isProviderEnabled(provider)) return false;
            // No distance gate: a stationary member still needs genuinely fresh presence.
            locationManager.requestLocationUpdates(provider,(long)registeredRequestMs,0,
                this,Looper.getMainLooper());
            return true;
        } catch (IllegalArgumentException | SecurityException exception) { return false; }
    }

    private Location newestLastKnownLocation() {
        Location network = lastKnown(LocationManager.NETWORK_PROVIDER);

        Location gps = lastKnown(LocationManager.GPS_PROVIDER);

        if (network == null) {
            return gps;
        }

        if (gps == null) {
            return network;
        }

        return gps.getTime() >= network.getTime() ? gps : network;
    }

    private Location lastKnown(String provider) {
        try {
            if (!locationManager.isProviderEnabled(provider)) {
                return null;
            }

            return locationManager.getLastKnownLocation(provider);
        } catch (IllegalArgumentException | SecurityException exception) {
            return null;
        }
    }

    private void removeLocationUpdates() {
        registrationGeneration++;
        mainHandler.removeCallbacks(stopFallbackBurst);
        if (fused != null) fused.removeLocationUpdates(burstCallback);
        if (fusedRegistered && fused != null) {
            fusedRegistered = false;
            fused.removeLocationUpdates(fusedCallback);
        }
        if (locationManager != null) {
            try { locationManager.removeUpdates(this); } catch (SecurityException ignored) { }
        }
        updatesRegistered = false;
    }

    private void refreshAcquisition(boolean force) {
        if (destroyed || !running) return;
        if (!isStartRequested(this) || !hasTrackingConsent(this)) { stopUnavailable(); return; }
        if (!isLocationEnabled(this)) { removeLocationUpdates(); disarmMotion(); return; }
        if (!ownsCurrentSession()) return;
        boolean background = isAppInBackground(this);
        boolean sustainedRest = policy.sustainedRest() && LocationPolicy.usable(policy.latest, System.currentTimeMillis());
        if (background && (sustainedRest || acquisition.quiet) && !motionArmed
            && sensorManager != null && motionSensor != null) {
            motionArmed = sensorManager.requestTriggerSensor(motionListener, motionSensor);
        }
        // Without a working motion wake-up, keep precision instead of risking missed encounters.
        boolean changed = acquisition.update(background && motionArmed, sustainedRest,
            policy.latest, SystemClock.elapsedRealtime());
        if (acquisition.quiet || !policy.transportAlignment
            || policy.androidRequestMs!=TransportPhasePolicy.BASE_INTERVAL_MS) transportPhase.reset();
        if (changed || force) {
            removeLocationUpdates();
            try { registerLocationUpdates(); } catch (RuntimeException error) { stopUnavailable(); return; }
        } else if (registeredRequestMs != desiredRequestInterval()) {
            try {
                if (fusedRegistered && fused!=null) registerFusedRequest(desiredRequestInterval());
                else { removeLocationUpdates(); registerLocationUpdates(); }
            } catch (RuntimeException error) { stopUnavailable(); return; }
        }
        if (!acquisition.quiet) disarmMotion();
    }

    private void disarmMotion() {
        if (motionArmed && sensorManager != null) sensorManager.cancelTriggerSensor(motionListener, motionSensor);
        motionArmed = false;
    }

    private void requestPrecisionBurst() {
        if (!canRun(this) || !hasFineLocationPermission(this)) return;
        if (fusedRegistered && fused != null) {
            LocationRequest request = new LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, 5_000)
                .setMinUpdateIntervalMillis(5_000).setMaxUpdateAgeMillis(0)
                .setDurationMillis(LocationAcquisitionPolicy.BURST_MS).setWaitForAccurateLocation(true).build();
            try {
                fused.requestLocationUpdates(request, burstCallback, Looper.getMainLooper())
                    .addOnFailureListener(error -> { /* The balanced request remains active. */ });
            } catch (SecurityException denied) {
                if (!hasLocationPermission(this)) stopUnavailable();
            }
        } else if (locationManager != null && registerProvider(LocationManager.GPS_PROVIDER)) {
            mainHandler.removeCallbacks(stopFallbackBurst);
            mainHandler.postDelayed(stopFallbackBurst, LocationAcquisitionPolicy.BURST_MS);
        }
    }

    private static LocationPolicy.Fix fix(Location location) {
        return new LocationPolicy.Fix(location.getLatitude(),location.getLongitude(),
            location.hasAccuracy()?location.getAccuracy():-1,location.getTime(),
            location.hasSpeed()?location.getSpeed():-1);
    }

    private static boolean usable(Location location) {
        if (location == null || !LocationPolicy.usable(fix(location),System.currentTimeMillis())) return false;
        long age = SystemClock.elapsedRealtimeNanos() - location.getElapsedRealtimeNanos();
        return location.getElapsedRealtimeNanos() > 0 && age >= 0 && age <= 90_000_000_000L;
    }

    private void sendLocation(Location location) {
        String token = readToken(this);
        // While stationary only the presence sample goes out (forceNextSend); renewals do the rest.
        if (presence.isStationary() && presenceConfirmed && !forceNextSend) return;
        boolean force = transportPhase.forceUpload() || forceNextSend;

        if (destroyed || sending || !ownsCurrentSession() || !canRun(this) || !usable(location)
            || location.getElapsedRealtimeNanos() < ownerSelectedAtNanos
            || !transportPhase.permitsUpload(fix(location),policy.lastSent)
            || !policy.shouldSend(fix(location),System.currentTimeMillis(),SystemClock.elapsedRealtime(),force)) {
            return;
        }
        forceNextSend = false;
        sendingPresenceSample = presence.isStationary();

        JSONObject body = new JSONObject();

        try {
            body.put("latitude", location.getLatitude());

            body.put("longitude", location.getLongitude());

            body.put("accuracy", location.hasAccuracy() ? location.getAccuracy() : 0);

            body.put("active", true);

            body.put("visible", true);

            body.put("app_state", isAppInBackground(this) ? "background" : "foreground");

            body.put("timestamp", location.getTime());
            body.put("location_policy_version", 1);
            body.put("presence", presencePayload());
        } catch (JSONException exception) {
            return;
        }

        sending = true;
        policy.attempted(SystemClock.elapsedRealtime());
        final int requestGeneration = generation;

        NETWORK.execute(() -> {
            if (destroyed || requestGeneration != generation || !token.equals(readToken(this))) return;
            if (!canRun(this) || !usable(location)) {
                mainHandler.post(() -> {
                    if (destroyed || requestGeneration != generation) return;
                    sending = false;
                    if (!hasTrackingConsent(this)) stopUnavailable();
                    else if (lastUsableLocation != null) sendLocation(new Location(lastUsableLocation));
                });
                return;
            }
            LocationUploadResult response = post(token, body);

            Location sentLocation = new Location(location);

            mainHandler.post(() -> {
                if (!destroyed && requestGeneration == generation && ownsCurrentSession()) {
                    finishSend(token,response,sentLocation);
                }
            });
        });
    }

    private void finishSend(String token, LocationUploadResult response, Location sentLocation) {
        sending = false;

        if (response.authorizationExpired) {
            expireAuthorization(this, token);

            stopSelf();

            return;
        }

        if (response.collectionDisabled) {
            preferences(this).edit().putBoolean(COLLECTION_SUSPENDED, true).apply();
            stop(this);
            return;
        }

        boolean success = response.accepted;
        if (sendingPresenceSample && success) {
            presencePending = false;
            if ("stationary".equals(response.presence)) confirmPresence();
            else presenceNotKept();
        }
        sendingPresenceSample = false;
        if (presencePending) sendPresenceSample();
        if (!success && !response.retryable) policy.declined(SystemClock.elapsedRealtime());
        else policy.completed(fix(sentLocation),SystemClock.elapsedRealtime(),success);
        if (success && transportPhase.acknowledged(fix(sentLocation))) refreshAcquisition(false);
        mainHandler.removeCallbacks(retry);
        if (!success && response.retryable && canRun(this)) {
            mainHandler.postDelayed(retry,(long)policy.retryDelay(SystemClock.elapsedRealtime()));
        } else if (success && lastUsableLocation != null && usable(lastUsableLocation)) {
            sendLocation(new Location(lastUsableLocation));
        }

        if (!isVisible(this)) {
            String currentToken = readToken(this);

            if (token.equals(currentToken)) {
                sendPresence(this, token, true, false);
            } else if (!isValidToken(currentToken)) {
                sendPresence(this, token, false, false);
            }
        }
    }

    private void stopUnavailable() {
        // A temporary provider/OS failure must not erase the member's choice.
        // Explicit stop, invisibility, logout and revoked tokens still clear it.
        recordEvent(this, stopReason(this));
        // A killed or temporarily failing service keeps the geofence; a real stop removes it.
        if (!isStartRequested(this) || !hasTrackingConsent(this)) PresenceGeofence.disarm(this);
        presencePending = false;
        mainHandler.removeCallbacks(presenceSampleRetry);
        running = false;
        generation++;
        sending = false;
        mainHandler.removeCallbacks(acquisitionTick);
        mainHandler.removeCallbacks(stopFallbackBurst);
        disarmMotion();
        mainHandler.removeCallbacks(retry);
        removeLocationUpdates();

        stopSelf();
    }

    private static void expireAuthorization(Context context, String rejectedToken) {
        Context app = context.getApplicationContext();
        // Compare and clear on the same thread as login/logout. A late response
        // from an old token must never clear a newly selected account.
        new Handler(Looper.getMainLooper()).post(() -> {
            if (!rejectedToken.equals(readToken(app))) return;
            clearToken(app);
            stop(app);
            Intent event = new Intent(ACTION_AUTHORIZATION_EXPIRED);
            event.setPackage(app.getPackageName());
            app.sendBroadcast(event);
        });
    }

    private boolean ownsCurrentSession() {
        return isStartRequested(this) && ownerToken.equals(readToken(this))
            && ownerMemberId.equals(readMemberId(this));
    }

    private void resetOwner(String token, String memberId) {
        generation++;
        ownerToken = token;
        ownerMemberId = memberId;
        ownerSelectedAtNanos = SystemClock.elapsedRealtimeNanos();
        sending = false;
        lastUsableLocation = null;
        mainHandler.removeCallbacks(retry);
        lastGenuinePreciseAt = 0;
        policy = new LocationPolicy();
        transportPhase = new TransportPhasePolicy();
        restorePolicy();
        acquisition = new LocationAcquisitionPolicy(SystemClock.elapsedRealtime());
        recovery = new LocationAcquisitionRecovery(SystemClock.elapsedRealtime());
        removeLocationUpdates();
        disarmMotion();
    }

    private boolean isDeviceIdle() {
        PowerManager power = (PowerManager) getSystemService(Context.POWER_SERVICE);
        return power != null && power.isDeviceIdleMode();
    }

    private static LocationUploadResult post(String token, JSONObject body) {
        HttpURLConnection connection = null;

        try {
            byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);

            connection = (HttpURLConnection) new URL(ENDPOINT).openConnection();

            connection.setRequestMethod("POST");

            connection.setConnectTimeout(15_000);

            connection.setReadTimeout(20_000);

            connection.setDoOutput(true);

            connection.setUseCaches(false);
            connection.setInstanceFollowRedirects(false);

            connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");

            connection.setRequestProperty("Accept", "application/json");

            connection.setRequestProperty("Authorization", "Bearer " + token);

            connection.setFixedLengthStreamingMode(bytes.length);

            try (OutputStream output = connection.getOutputStream()) {
                output.write(bytes);
            }

            int status = connection.getResponseCode();

            String text = readResponse(connection, status);
            boolean acknowledged = false, accepted = false;
            String reason = "", presence = "";
            try {
                JSONObject result = new JSONObject(text);
                acknowledged = Boolean.TRUE.equals(result.opt("success"));
                accepted = !Boolean.FALSE.equals(result.opt("accepted"));
                reason = result.optString("reason", "");
                presence = result.isNull("presence") ? "" : result.optString("presence", "");
            } catch (JSONException ignored) { /* HTML and empty responses are not acknowledgements. */ }
            return new LocationUploadResult(status, acknowledged, accepted, reason, presence);
        } catch (IOException exception) {
            // Only a failed exchange closes the socket. A fully read response returns it to
            // the keep-alive pool, so the next upload skips a new TCP + TLS handshake (radio time).
            if (connection != null) connection.disconnect();
            return new LocationUploadResult(0, false, false);
        }
    }

    private static String readResponse(HttpURLConnection connection, int status) throws IOException {
        InputStream input = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
        if (input == null) return "";
        try (InputStream stream = input; ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[1024];
            int count;
            while ((count = stream.read(buffer)) != -1) {
                if (output.size() + count > 65_536) throw new IOException("Resposta demasiado grande.");
                output.write(buffer, 0, count);
            }
            return output.toString(StandardCharsets.UTF_8.name());
        }
    }

    private static String timestamp(Date date) {
        SimpleDateFormat format = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);

        format.setTimeZone(TimeZone.getTimeZone("UTC"));

        return format.format(date);
    }

    private static SharedPreferences preferences(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /** Last lifecycle event (why the service stopped or how it was revived), for device diagnostics. */
    static void recordEvent(Context context, String event) {
        // Visible with: adb logcat -s MargotLocation (same steps as LOCATION_PRESENCE on iOS).
        android.util.Log.i("MargotLocation", "LOCATION_PRESENCE " + event);
        preferences(context).edit().putString(LAST_EVENT, event)
            .putLong(LAST_EVENT_AT, System.currentTimeMillis()).apply();
    }

    static String lastEvent(Context context) { return preferences(context).getString(LAST_EVENT, ""); }

    static long lastEventAt(Context context) { return preferences(context).getLong(LAST_EVENT_AT, 0); }

    private static String stopReason(Context context) {
        if (!isStartRequested(context)) return "stop_requested";
        if (!isVisible(context)) return "stop_invisible";
        if (isCollectionSuspended(context)) return "stop_collection_suspended";
        if (!hasLocationPermission(context)) return "stop_no_permission";
        if (!isValidToken(readToken(context))) return "stop_no_token";
        if (!isLocationEnabled(context)) return "stop_location_off";
        return "stop_provider_error";
    }

    private static void setStartRequested(Context context, boolean requested) {
        preferences(context).edit().putBoolean(START_REQUESTED, requested).apply();
    }

    private static void cancelNotification(Context context) {
        NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);

        if (manager != null) {
            manager.cancel(NOTIFICATION_ID);
        }
    }
}
