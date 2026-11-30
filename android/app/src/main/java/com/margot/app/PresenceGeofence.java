package com.margot.app;

import android.Manifest;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.util.Log;
import com.google.android.gms.common.ConnectionResult;
import com.google.android.gms.common.GoogleApiAvailability;
import com.google.android.gms.location.Geofence;
import com.google.android.gms.location.GeofencingRequest;
import com.google.android.gms.location.LocationServices;
import java.util.Collections;

/**
 * ~150 m geofence kept by Google Play Services while the member is stationary. It survives our
 * process being killed (Samsung/Xiaomi battery managers): leaving the circle delivers
 * PresenceGeofenceReceiver, which tells the server and restarts the service (geofence transitions
 * are an Android 12+ exemption for starting a location foreground service from the background).
 */
final class PresenceGeofence {
    static final String ID = "margot.presence";
    static final float RADIUS_METRES = 150f;
    static final int TTL_WITH_GEOFENCE = 7200, TTL_WITHOUT_GEOFENCE = 1800;

    private PresenceGeofence() { }

    /** Geofences need Play Services, precise location and, on Android 10+, "Allow all the time". */
    static boolean possible(Context context) {
        if (context.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) return false;
        if (!BackgroundLocationService.hasBackgroundLocationPermission(context)) return false;
        return GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(context) == ConnectionResult.SUCCESS;
    }

    static int ttlSeconds(boolean geofencePossible) {
        return geofencePossible ? TTL_WITH_GEOFENCE : TTL_WITHOUT_GEOFENCE;
    }

    static void arm(Context context, double latitude, double longitude) {
        if (!possible(context)) return;
        Context app = context.getApplicationContext();
        Geofence fence = new Geofence.Builder().setRequestId(ID)
            .setCircularRegion(latitude, longitude, RADIUS_METRES)
            .setExpirationDuration(Geofence.NEVER_EXPIRE)
            .setTransitionTypes(Geofence.GEOFENCE_TRANSITION_EXIT)
            .setNotificationResponsiveness(30_000).build();
        GeofencingRequest request = new GeofencingRequest.Builder().setInitialTrigger(0).addGeofence(fence).build();
        try {
            LocationServices.getGeofencingClient(app).addGeofences(request, pendingIntent(app))
                .addOnFailureListener(error -> Log.w("MargotLocation", "Geofence unavailable: " + error.getClass().getSimpleName()));
        } catch (SecurityException | IllegalArgumentException unavailable) {
            Log.w("MargotLocation", "Geofence unavailable: " + unavailable.getClass().getSimpleName());
        }
    }

    static void disarm(Context context) {
        Context app = context.getApplicationContext();
        if (GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(app) != ConnectionResult.SUCCESS) return;
        try {
            LocationServices.getGeofencingClient(app).removeGeofences(Collections.singletonList(ID));
        } catch (RuntimeException ignored) { }
    }

    private static PendingIntent pendingIntent(Context app) {
        Intent intent = new Intent(app, PresenceGeofenceReceiver.class);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        // Play Services adds the transition to the intent: it must be mutable on Android 12+.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) flags |= PendingIntent.FLAG_MUTABLE;
        return PendingIntent.getBroadcast(app, 7, intent, flags);
    }
}
