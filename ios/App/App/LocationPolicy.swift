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

#if canImport(CoreLocation)
import CoreLocation
/// Both native location owners use the same acquisition settings. Core Location schedules
/// delivery; the timer is a best-effort freshness check while the process can run.
final class StationaryLocationMonitor {
  private let manager: CLLocationManager
  private var anchor: LocationPolicy.Fix?
  private var timer: DispatchWorkItem?
  private var checkingSince: Double?
  private var latestGoodCapture: Double?
  var isResting: Bool { anchor != nil }

  init(manager: CLLocationManager) { self.manager = manager }
  deinit { timer?.cancel() }

  func reset() {
    timer?.cancel()
    timer = nil
    anchor = nil
    checkingSince = nil
    latestGoodCapture = nil
    manager.desiredAccuracy = kCLLocationAccuracyNearestTenMeters
    manager.distanceFilter = kCLDistanceFilterNone
  }

  func observe(_ fix: LocationPolicy.Fix, accepted: Bool, policy: LocationPolicy,
               background: Bool, now: Double) {
    guard background else {
      if isResting { reset(); policy.resetRestEvidence() }
      return
    }
    guard now - fix.capturedAt <= 15_000, now - fix.capturedAt >= -5000,
          fix.accuracy.isFinite, fix.accuracy > 0,
          abs(fix.latitude) <= 90, abs(fix.longitude) <= 180 else { return }
    if let anchor {
      guard fix.capturedAt > anchor.capturedAt else { return }
      // Even a coarse fix can wake acquisition. Only accepted samples go to the server.
      if (fix.accuracy <= 100 && fix.speed >= 0.8)
          || LocationPolicy.distance(anchor, fix) > max(25, anchor.accuracy + fix.accuracy) {
        reset()
        policy.resetRestEvidence()
        return
      }
      guard accepted, fix.accuracy <= 100 else { return }
      latestGoodCapture = fix.capturedAt
      if let checkingSince, fix.capturedAt >= checkingSince {
        reduceAccuracy(interval: policy.stationarySendMs / 1000)
      }
    } else if accepted && policy.sustainedRest {
      anchor = fix
      latestGoodCapture = fix.capturedAt
      reduceAccuracy(interval: policy.stationarySendMs / 1000)
    }
  }

  private func reduceAccuracy(interval: TimeInterval) {
    checkingSince = nil
    manager.desiredAccuracy = kCLLocationAccuracyHundredMeters
    manager.distanceFilter = 30
    schedule(after: interval) { [weak self] in
      guard let self, self.isResting else { return }
      let now = LocationPolicy.wallNow
      if let capture = self.latestGoodCapture, now - capture <= 30_000 {
        self.reduceAccuracy(interval: interval)
        return
      }
      self.checkingSince = now
      // Fresh presence without waking GPS: keep 100 m accuracy (Wi-Fi/cell), lift the distance gate briefly.
      self.manager.distanceFilter = kCLDistanceFilterNone
      self.schedule(after: 15) { [weak self] in self?.reduceAccuracy(interval: interval) }
    }
  }

  private func schedule(after delay: TimeInterval, _ action: @escaping () -> Void) {
    timer?.cancel()
    let work = DispatchWorkItem(block: action)
    timer = work
    DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: work)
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

  init(data: Data?, statusCode: Int?, error: Error?) {
    self.statusCode = statusCode
    let json = data.flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String:Any]
    success = error == nil && statusCode.map { (200...299).contains($0) } == true
      && json?["success"] as? Bool == true
    let acceptance = json?["accepted"]
    accepted = success && (acceptance == nil || acceptance as? Bool == true)
    reason = json?["reason"] as? String
  }
}


final class LocationUploadRedirectDelegate: NSObject, URLSessionTaskDelegate {
  static let shared = LocationUploadRedirectDelegate()
  func urlSession(_ session: URLSession, task: URLSessionTask,
    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
    completionHandler: @escaping (URLRequest?) -> Void) { completionHandler(nil) }
}
