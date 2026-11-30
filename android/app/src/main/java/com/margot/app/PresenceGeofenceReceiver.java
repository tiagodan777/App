package com.margot.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;
import com.google.android.gms.location.Geofence;
import com.google.android.gms.location.GeofencingEvent;

/** The member left the place where they were stationary (works even if our process was killed). */
public final class PresenceGeofenceReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        GeofencingEvent event = intent == null ? null : GeofencingEvent.fromIntent(intent);
        if (event == null || event.hasError() || event.getGeofenceTransition() != Geofence.GEOFENCE_TRANSITION_EXIT) return;
        Context app = context.getApplicationContext();
        BackgroundLocationService.recordEvent(app, "geofence_exit");
        PresenceGeofence.disarm(app);
        if (!BackgroundLocationService.isStartRequested(app)) return;
        if (BackgroundLocationService.onGeofenceExit()) return; // Running service handles it.
        PendingResult pending = goAsync();
        new Thread(() -> {
            try {
                // Clear the server's "stationary" now so nobody sees us where we no longer are.
                BackgroundLocationService.sendPresenceMoving(app);
            } finally {
                pending.finish();
            }
        }, "MargotPresenceExit").start();
        try {
            // Geofence transitions may start a location foreground service from the background.
            BackgroundLocationService.start(app);
            BackgroundLocationService.recordEvent(app, "geofence_restart");
        } catch (RuntimeException denied) {
            Log.w("MargotLocation", "Geofence restart denied: " + denied.getClass().getSimpleName());
            LocationWatchdogWorker.notifyOncePerStop(app, "geofence_start_denied");
        }
    }
}
