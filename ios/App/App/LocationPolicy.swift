import Foundation

/// Same policy and bounds as Android LocationPolicy. No platform side effects; milliseconds.
final class LocationPolicy {
  static let version = "native-battery-3"
  // Identifier of the ~100 m wake-up circle shared by the plugin and the relaunch coordinator.
  static let wakeRegionIdentifier = "margot.presence.wake"
  // Enabled only by a server policy deployed with temporal proximity matching.
  private(set) var transportAlignment = false
  static let transportSendMs: Double = 10_000
  private var transportUntilCapture = -Double.greatestFiniteMagnitude
  static let maxAgeMs: Double = 90_000
  static let maxAccuracy: Double = 100
  struct Fix {
    let latitude: Double, longitude: Double, accuracy: Double, capturedAt: Double, speed: Double
  }
  var movingSendMs: Double = 60_000, stationarySendMs: Double = 180_000, minimumSendMs: Double = 5_000
  var movementMetres: Double = 20, stationaryAfterMs: Double = 120_000, androidRequestMs: Double = 30_000
  private(set) var latest: Fix?, lastSent: Fix?
  private var anchor: Fix?, anchorAt: Double = 0, previousObservation = -Double.greatestFiniteMagnitude
  private var stableSamples = 0
  private(set) var stationary = false
  private(set) var received = 0, rejected = 0, attempts = 0, successes = 0, failures = 0
  private var lastSuccess = -Double.greatestFiniteMagnitude, lastAttempt = -Double.greatestFiniteMagnitude
  private var retryAt: Double = 0, consecutiveFailures = 0

  @discardableResult func configure(_ values: [String: Double]) -> Bool {
    let keys = ["moving_send_seconds", "stationary_send_seconds", "minimum_send_seconds",
      "movement_metres", "stationary_after_seconds", "android_request_seconds"]
    let low: [Double] = [15,60,5,10,60,10], high: [Double] = [60,240,30,25,300,30]
    let alignment = values["transport_alignment_version"] ?? 0
    guard (values.count == 6 || (values.count == 7 && values["transport_alignment_version"] != nil)),
      alignment == 0 || alignment == 1 else { return false }
    var v = [Double]()
    for i in 0..<6 {
      guard let n = values[keys[i]], n.isFinite, n >= low[i], n <= high[i] else { return false }
      v.append(n)
    }
    guard v[2] <= v[0], v[1] >= v[0] else { return false }
    movingSendMs=v[0]*1000; stationarySendMs=v[1]*1000; minimumSendMs=v[2]*1000
    movementMetres=v[3]; stationaryAfterMs=v[4]*1000; androidRequestMs=v[5]*1000
    transportAlignment = alignment == 1
    return true
  }
  func inTransport(_ fix: Fix?, _ wallNow: Double) -> Bool {
    guard transportAlignment, let fix = fix, Self.usable(fix,wallNow) else { return false }
    return fix.accuracy <= 25 && fix.speed.isFinite && fix.speed >= 0 && fix.speed <= 55
      && (fix.speed >= 5 || fix.capturedAt <= transportUntilCapture)
      && wallNow-fix.capturedAt <= 15_000
  }
  static func usable(_ fix: Fix?, _ wallNow: Double) -> Bool {
    guard let f = fix else { return false }
    return f.latitude.isFinite && f.longitude.isFinite && f.accuracy.isFinite && f.capturedAt.isFinite
      && abs(f.latitude)<=90 && abs(f.longitude)<=180 && f.accuracy>0 && f.accuracy<=maxAccuracy
      && wallNow-f.capturedAt >= -5000 && wallNow-f.capturedAt <= maxAgeMs
  }
  @discardableResult func observe(_ fix: Fix, _ wallNow: Double, _ elapsedNow: Double) -> Bool {
    received += 1
    guard Self.usable(fix,wallNow), latest.map({ fix.capturedAt > $0.capturedAt }) ?? true else {
      rejected += 1; return false
    }
    if let last = latest, wallNow-last.capturedAt<60_000, last.accuracy<=25,
      fix.accuracy>50, Self.distance(last,fix)>50 { rejected += 1; return false }
    // Two more short-interval samples after stopping let the server observe the
    // stop before returning to the normal stationary heartbeat.
    if transportAlignment && fix.accuracy<=25 && fix.speed>=5 && fix.speed<=55 {
      transportUntilCapture=fix.capturedAt+20_000
    }
    latest=fix
    let stable = fix.accuracy<=50 && (!fix.speed.isFinite || fix.speed<0.5)
    if !stable || anchor == nil || elapsedNow-previousObservation>60_000
      || anchor.map({ Self.distance($0,fix)>max(15,min(50,$0.accuracy+fix.accuracy)) }) == true {
      anchor=fix; anchorAt=elapsedNow; stableSamples=0; stationary=false
    }
    stableSamples += 1; previousObservation=elapsedNow
    stationary=stable && stableSamples>=3 && elapsedNow-anchorAt>=stationaryAfterMs
    return true
  }
  var sustainedRest: Bool {
    guard stationary, let first = anchor, let last = latest else { return false }
    return last.capturedAt - first.capturedAt >= max(180_000, stationaryAfterMs)
  }

  func resetRestEvidence() {
    anchor = nil
    stableSamples = 0
    stationary = false
  }

  func shouldSend(_ fix: Fix, _ wallNow: Double, _ elapsedNow: Double, force: Bool = false,
                  resting: Bool = false) -> Bool {
    guard Self.usable(fix,wallNow), fix.capturedAt>discardedCapture, elapsedNow>=retryAt, elapsedNow-lastAttempt>=5000 else { return false }
    guard let last = lastSent else { return true }
    guard fix.capturedAt>last.capturedAt else { return false }
    if resting {
      // Use capture time: a slow ACK must not cost a whole stationary interval.
      // Resting uses Wi-Fi/cell fixes (no GPS); the server accepts up to 100 m.
      return fix.accuracy <= 100 && fix.capturedAt - last.capturedAt >= stationarySendMs - 1000
    }
    // Limit radio uploads in transport, including forced/resume callbacks. Measure
    // from the attempt, not its ACK: a slow ACK must not turn 10 s callbacks into 20 s.
    if inTransport(fix,wallNow) { return elapsedNow-lastAttempt >= Self.transportSendMs }
    guard elapsedNow-lastSuccess>=minimumSendMs else { return false }
    // Overlapping accuracy circles are GPS noise, not evidence of movement.
    let movementThreshold = max(movementMetres,last.accuracy+fix.accuracy)
    return force || Self.distance(last,fix)>=movementThreshold
      || elapsedNow-lastSuccess >= (stationary ? stationarySendMs : movingSendMs)
  }
  func attempted(_ now: Double) { attempts += 1; lastAttempt=now }
  func completed(_ fix: Fix, _ now: Double, success: Bool) {
    if success {
      successes += 1; lastSent=fix; lastSuccess=now; consecutiveFailures=0; retryAt=0
    } else {
      failures += 1; consecutiveFailures += 1
      retryAt=now+min(120_000,5000*pow(2,Double(min(5,consecutiveFailures-1))))
    }
  }
  // Acknowledged by HTTP but not stored. Suppress this sample, not newer captures.
  // This never increments successes or refreshes an acknowledged location.
  private var discardedCapture = -Double.greatestFiniteMagnitude
  func discarded(_ fix: Fix, _ now: Double) {
    discardedCapture = max(discardedCapture,fix.capturedAt)
    failures += 1
    retryAt = now + movingSendMs
  }
  func retryDelay(_ now: Double) -> Double { max(0,retryAt-now) }
  static func distance(_ a: Fix, _ b: Fix) -> Double {
    let p=(b.latitude-a.latitude)*Double.pi/180, l=(b.longitude-a.longitude)*Double.pi/180
    let h=pow(sin(p/2),2)+cos(a.latitude*Double.pi/180)*cos(b.latitude*Double.pi/180)*pow(sin(l/2),2)
    return 12_742_000*asin(sqrt(min(1,h)))
  }
}

/// Parado vs. em movimento, igual em iOS, Android (PresenceDetector.java) e na simulação PHP.
/// Parado: pelo menos 120 s de posições (≥3) todas dentro de 30–80 m da melhor delas.
/// Sai de parado: uma posição fiável a andar (≤25 m e ≥2 m/s) ou longe da âncora.
struct PresenceDetector {
  static let stillForMs: Double = 120_000
  static let windowMs: Double = 180_000
  private(set) var stationary = false
  private(set) var anchor: LocationPolicy.Fix?
  private var samples: [LocationPolicy.Fix] = []

  enum Event { case becameStationary(LocationPolicy.Fix), becameMoving }

  static func stillRadius(_ a: LocationPolicy.Fix, _ b: LocationPolicy.Fix) -> Double {
    max(30, min(80, a.accuracy + b.accuracy))
  }
  static func exitDistance(_ anchor: LocationPolicy.Fix, _ fix: LocationPolicy.Fix) -> Double {
    max(60, min(150, anchor.accuracy + fix.accuracy + 30))
  }

  mutating func reset() { stationary = false; anchor = nil; samples = [] }

  mutating func forceMoving() -> Bool {
    let was = stationary
    reset()
    return was
  }

  mutating func observe(_ fix: LocationPolicy.Fix) -> Event? {
    guard fix.accuracy.isFinite, fix.accuracy > 0, fix.accuracy <= LocationPolicy.maxAccuracy,
      fix.latitude.isFinite, fix.longitude.isFinite else { return nil }
    let walking = fix.accuracy <= 25 && fix.speed.isFinite && fix.speed >= 2
    if stationary, let anchor {
      guard fix.capturedAt > anchor.capturedAt else { return nil }
      if walking || LocationPolicy.distance(anchor, fix) > Self.exitDistance(anchor, fix) {
        reset()
        samples = [fix]
        return .becameMoving
      }
      return nil
    }
    if let last = samples.last, fix.capturedAt <= last.capturedAt { return nil }
    if walking || (fix.accuracy <= 25 && fix.speed.isFinite && fix.speed >= 1) { samples = [fix]; return nil }
    samples.append(fix)
    samples.removeAll { fix.capturedAt - $0.capturedAt > Self.windowMs }
    // Drop the oldest readings until every reading fits around the best one.
    while samples.count > 1 {
      let best = samples.min { $0.accuracy < $1.accuracy }!
      if samples.allSatisfy({ LocationPolicy.distance(best, $0) <= Self.stillRadius(best, $0) }) { break }
      samples.removeFirst()
    }
    guard samples.count >= 3, let first = samples.first,
      fix.capturedAt - first.capturedAt >= Self.stillForMs else { return nil }
    let best = samples.min { $0.accuracy < $1.accuracy }!
    stationary = true
    anchor = best
    samples = []
    return .becameStationary(best)
  }
}

#if canImport(CoreLocation)
import CoreLocation
import OSLog
#if canImport(UIKit)
import UIKit
#endif
/// Shared by the plugin and the relaunch coordinator (each with its own CLLocationManager).
///
/// Moving: precise standard updates (the owner uploads as before).
/// Stationary (confirmed by PresenceDetector): the owner uploads ONE sample with
/// presence.mode = "stationary"; the server keeps the member visible for up to ttl_s without new
/// fixes. Here we arm a ~150 m system geofence (relaunches the app when the member leaves, even
/// if it was closed), keep only cheap Wi-Fi/cell updates (100 m, 50 m filter) and renew the
/// presence every 10 min while the process is alive, without GPS.
/// Leaving (geofence exit, a far fix, a walking fix, foreground) ⇒ moving again, precise.
final class StationaryLocationMonitor {
  static let renewEvery: TimeInterval = 10 * 60
  static let renewEveryLowBattery: TimeInterval = 5 * 60
  static let lowBattery = 15
  static let regionRadius: CLLocationDistance = 150
  static let ttlWithWakeRegion = 7200
  static let ttlWithoutWakeRegion = 900
  private static let log = Logger(subsystem: "com.margot.app", category: "LocationPresence")
  private let manager: CLLocationManager
  private var detector = PresenceDetector()
  private var timer: DispatchWorkItem?
  private var regionArmed = false
  /// Upload one sample carrying the stationary presence (anchor coordinates, newest capture time).
  var onStationary: ((CLLocation) -> Void)?
  /// Upload the current position with presence "moving" (nil: ask the owner for a fresh fix).
  var onMoving: ((CLLocation?) -> Void)?
  /// Renew the stationary presence without a new fix (presence_only).
  var onRenew: (([String: Any]) -> Void)?
  private(set) var renewals = 0, transitions = 0
  /// Stationary is only trusted after the server answered presence = "stationary".
  /// Until then (or if it never does) the owner keeps uploading as before.
  private(set) var confirmed = false
  private var unsupportedUntil: Date = .distantPast
  static let unsupportedPause: TimeInterval = 30 * 60
  /// Battery percentage (-1 unknown) and charging. The server shortens or drops the stationary
  /// validity when the phone is about to die (no "ghost" for hours after it switches off).
  var battery: () -> (level: Int, charging: Bool) = StationaryLocationMonitor.systemBattery
  var isResting: Bool { detector.stationary && confirmed }
  var awaitingConfirmation: Bool { detector.stationary && !confirmed }

  static func systemBattery() -> (level: Int, charging: Bool) {
    #if canImport(UIKit) && os(iOS)
    let device = UIDevice.current
    device.isBatteryMonitoringEnabled = true
    let level = device.batteryLevel < 0 ? -1 : Int((device.batteryLevel * 100).rounded())
    return (level, device.batteryState == .charging || device.batteryState == .full)
    #else
    return (-1, false)
    #endif
  }

  init(manager: CLLocationManager) { self.manager = manager }
  deinit { timer?.cancel() }

  var presencePayload: [String: Any] {
    guard detector.stationary else { return ["mode": "moving"] }
    let power = battery()
    return ["mode": "stationary", "radius_m": Int(Self.regionRadius),
            "ttl_s": regionPossible ? Self.ttlWithWakeRegion : Self.ttlWithoutWakeRegion,
            "battery": power.level, "charging": power.charging]
  }

  /// Foreground, permission changes, stop: precise again, no geofence, no renewals.
  func reset() {
    timer?.cancel()
    timer = nil
    detector.reset()
    confirmed = false
    disarmRegion()
    precise()
  }

  func observe(_ fix: LocationPolicy.Fix, location: CLLocation, background: Bool) {
    // The server did not keep a previous stationary presence: behave as before for a while.
    if !detector.stationary && Date() < unsupportedUntil { return }
    guard let event = detector.observe(fix) else { return }
    switch event {
    case .becameStationary(let anchor):
      transitions += 1
      confirmed = false
      pendingBackground = background
      pendingAnchor = anchor
      Self.log.notice("LOCATION_PRESENCE stationary? (accuracy \(Int(anchor.accuracy), privacy: .public) m, waiting for the server)")
      let sample = CLLocation(
        coordinate: CLLocationCoordinate2D(latitude: anchor.latitude, longitude: anchor.longitude),
        altitude: 0, horizontalAccuracy: anchor.accuracy, verticalAccuracy: -1, course: -1, speed: 0,
        timestamp: max(location.timestamp, Date(timeIntervalSince1970: anchor.capturedAt / 1000)))
      onStationary?(sample)
    case .becameMoving:
      leaveStationary(reason: "far or walking fix")
      onMoving?(location)
    }
  }

  private var pendingBackground = false
  private var pendingAnchor: LocationPolicy.Fix?

  /// Reply to an accepted upload that carried presence "stationary".
  /// Only "stationary" from the server lets the phone stop uploading and switch off GPS.
  func presenceAccepted(serverPresence: String?, background: Bool) {
    guard detector.stationary, !confirmed else { return }
    guard serverPresence == "stationary", let anchor = pendingAnchor ?? detector.anchor else {
      Self.log.notice("LOCATION_PRESENCE not kept by the server: uploading as before")
      unsupportedUntil = Date().addingTimeInterval(Self.unsupportedPause)
      timer?.cancel()
      timer = nil
      _ = detector.forceMoving()
      disarmRegion()
      precise()
      return
    }
    confirmed = true
    Self.log.notice("LOCATION_PRESENCE stationary confirmed")
    armRegion(around: anchor)
    if background || pendingBackground { cheap() }
    scheduleRenewal()
  }

  /// The member left the ~150 m circle (also delivered after iOS relaunches a closed app).
  func regionExited() {
    // Always act: the circle may have been armed by the other location owner (plugin/coordinator).
    leaveStationary(reason: "geofence exit")
    onMoving?(nil)
  }

  /// The server no longer has this presence (e.g. a newer fix elsewhere): measure again.
  func renewalRejected() {
    guard detector.stationary else { return }
    leaveStationary(reason: "renewal rejected")
    onMoving?(nil)
  }

  private func leaveStationary(reason: String) {
    transitions += 1
    Self.log.notice("LOCATION_PRESENCE moving (\(reason, privacy: .public))")
    timer?.cancel()
    timer = nil
    _ = detector.forceMoving()
    confirmed = false
    disarmRegion()
    precise()
  }

  private func scheduleRenewal() {
    timer?.cancel()
    let work = DispatchWorkItem { [weak self] in
      guard let self, self.detector.stationary, self.confirmed else { return }
      self.renewals += 1
      Self.log.notice("LOCATION_PRESENCE renew #\(self.renewals, privacy: .public)")
      self.onRenew?(self.presencePayload)
      self.scheduleRenewal()
    }
    timer = work
    let power = battery()
    let low = power.level >= 0 && power.level <= Self.lowBattery && !power.charging
    DispatchQueue.main.asyncAfter(deadline: .now() + (low ? Self.renewEveryLowBattery : Self.renewEvery), execute: work)
  }

  private func precise() {
    manager.desiredAccuracy = kCLLocationAccuracyNearestTenMeters
    manager.distanceFilter = kCLDistanceFilterNone
  }

  // Wi-Fi/cell only: keeps the process alive cheaply and still notices a ~100 m move.
  private func cheap() {
    manager.desiredAccuracy = kCLLocationAccuracyHundredMeters
    manager.distanceFilter = 50
  }

  private var regionPossible: Bool {
    manager.authorizationStatus == .authorizedAlways && CLLocationManager.isMonitoringAvailable(for: CLCircularRegion.self)
  }

  private func armRegion(around anchor: LocationPolicy.Fix) {
    regionArmed = false
    guard manager.authorizationStatus == .authorizedAlways,
      CLLocationManager.isMonitoringAvailable(for: CLCircularRegion.self) else { return }
    let region = CLCircularRegion(
      center: CLLocationCoordinate2D(latitude: anchor.latitude, longitude: anchor.longitude),
      radius: min(Self.regionRadius, manager.maximumRegionMonitoringDistance),
      identifier: LocationPolicy.wakeRegionIdentifier)
    region.notifyOnEntry = false
    region.notifyOnExit = true
    manager.startMonitoring(for: region) // Same identifier replaces any previous circle.
    regionArmed = true
  }

  private func disarmRegion() {
    regionArmed = false
    for region in manager.monitoredRegions where region.identifier == LocationPolicy.wakeRegionIdentifier {
      manager.stopMonitoring(for: region)
    }
  }
}

extension LocationPolicy {
  static let preferencesKey = "margot.location.policy.v1"
  static func fix(_ l: CLLocation) -> Fix {
    Fix(latitude:l.coordinate.latitude, longitude:l.coordinate.longitude,
        accuracy:l.horizontalAccuracy, capturedAt:l.timestamp.timeIntervalSince1970*1000, speed:l.speed)
  }
  static var wallNow: Double { Date().timeIntervalSince1970*1000 }
  static var elapsedNow: Double { ProcessInfo.processInfo.systemUptime*1000 }
  func restore() {
    if let values=UserDefaults.standard.dictionary(forKey:Self.preferencesKey) as? [String:Double] {
      configure(values)
    }
  }
  var diagnostics: [String:Any] {
    var data: [String:Any] = ["policy_version":Self.version, "mode":inTransport(latest,Self.wallNow) ? "transport" : (stationary ? "stationary" : "moving_or_unknown"),
     "transport_alignment_enabled":transportAlignment, "transport_send_seconds":Self.transportSendMs/1000,
     "locations_received":received, "locations_rejected":rejected,
     "upload_attempts":attempts, "upload_successes":successes, "upload_failures":failures,
     "stationary_send_seconds":stationarySendMs/1000, "moving_send_seconds":movingSendMs/1000]
    if let latest = latest { data["last_capture_age_seconds"] = max(0,(Self.wallNow-latest.capturedAt)/1000) }
    if let lastSent = lastSent { data["last_acknowledged_capture_ms"] = lastSent.capturedAt }
    return data
  }
}
#endif

// A transport success alone does not prove that the server stored the sample.
// Older server builds omit accepted on success; an explicit false always wins.
struct LocationUploadReply {
  let statusCode: Int?
  let success: Bool
  let accepted: Bool
  let reason: String?
  /// What the server did with presence ("stationary" only when it stored it).
  let presence: String?

  init(data: Data?, statusCode: Int?, error: Error?) {
    self.statusCode = statusCode
    let json = data.flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String:Any]
    success = error == nil && statusCode.map { (200...299).contains($0) } == true
      && json?["success"] as? Bool == true
    let acceptance = json?["accepted"]
    accepted = success && (acceptance == nil || acceptance as? Bool == true)
    reason = json?["reason"] as? String
    presence = json?["presence"] as? String
  }
}


final class LocationUploadRedirectDelegate: NSObject, URLSessionTaskDelegate {
  static let shared = LocationUploadRedirectDelegate()
  func urlSession(_ session: URLSession, task: URLSessionTask,
    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
    completionHandler: @escaping (URLRequest?) -> Void) { completionHandler(nil) }
}
