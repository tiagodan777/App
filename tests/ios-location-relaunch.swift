import CoreLocation
import Foundation
import Security

// These adapters are substituted only in the runner's temporary source copies.
// Production coordinator methods, policy decisions, token parsing, and upload
// response handling execute unchanged. Network tasks record data in memory.
enum TestClock {
  static var elapsedNow: Double = 100_000
  static var wall: Double?
}
final class TestUserDefaults {
  static let standard = TestUserDefaults()
  var values = [String: Any]()
  func object(forKey key: String) -> Any? { values[key] }
  func bool(forKey key: String) -> Bool { values[key] as? Bool ?? false }
  func dictionary(forKey key: String) -> [String: Any]? { values[key] as? [String: Any] }
  func set(_ value: Any?, forKey key: String) { values[key] = value }
  func removeObject(forKey key: String) { values.removeValue(forKey: key) }
}

protocol TestLocationManagerDelegate: AnyObject {}
enum TestAuthorizationStatus { case notDetermined, restricted, denied, authorizedAlways, authorizedWhenInUse }
final class TestLocationManager: NSObject {
  static var latest: TestLocationManager!
  static var servicesEnabled = true
  weak var delegate: TestLocationManagerDelegate?
  var authorizationStatus: TestAuthorizationStatus = .authorizedAlways
  var desiredAccuracy: CLLocationAccuracy = 0
  var distanceFilter: CLLocationDistance = 0
  var activityType: CLActivityType = .other
  var pausesLocationUpdatesAutomatically = false
  var showsBackgroundLocationIndicator = false
  var allowsBackgroundLocationUpdates = false
  var location: CLLocation?
  var updating = false
  var visits = false
  var significant = false
  var starts = 0
  override init() { super.init(); Self.latest = self }
  static func locationServicesEnabled() -> Bool { servicesEnabled }
  static func significantLocationChangeMonitoringAvailable() -> Bool { true }
  func startUpdatingLocation() { updating = true; starts += 1 }
  func stopUpdatingLocation() { updating = false }
  func startMonitoringVisits() { visits = true }
  func stopMonitoringVisits() { visits = false }
  func startMonitoringSignificantLocationChanges() { significant = true }
  func stopMonitoringSignificantLocationChanges() { significant = false }
  var monitoredRegions = Set<CLRegion>()
  func startMonitoring(for region: CLRegion) {
    monitoredRegions = monitoredRegions.filter { $0.identifier != region.identifier }
    monitoredRegions.insert(region)
  }
  func stopMonitoring(for region: CLRegion) { monitoredRegions.remove(region) }
  static func isMonitoringAvailable(for regionClass: AnyClass) -> Bool { true }
  var maximumRegionMonitoringDistance: CLLocationDistance = 10_000
}

struct TestBackgroundTaskIdentifier: Hashable {
  let rawValue: Int
  static let invalid = Self(rawValue: -1)
}
final class TestApplication {
  static let shared = TestApplication()
  enum State { case active, background }
  var applicationState = State.background
  static let protectedDataDidBecomeAvailableNotification = Notification.Name("TestProtectedDataAvailable")
  static let didBecomeActiveNotification = Notification.Name("TestDidBecomeActive")
  private var sequence = 0
  var active = Set<TestBackgroundTaskIdentifier>()
  func beginBackgroundTask(withName: String, expirationHandler: @escaping () -> Void) -> TestBackgroundTaskIdentifier {
    sequence += 1
    let id = TestBackgroundTaskIdentifier(rawValue: sequence)
    active.insert(id)
    return id
  }
  func endBackgroundTask(_ id: TestBackgroundTaskIdentifier) { active.remove(id) }
}

final class TestURLSessionConfiguration {
  static var `default`: TestURLSessionConfiguration { TestURLSessionConfiguration() }
  var timeoutIntervalForRequest: TimeInterval = 0
  var timeoutIntervalForResource: TimeInterval = 0
  var waitsForConnectivity = false
  var requestCachePolicy: URLRequest.CachePolicy = .useProtocolCachePolicy
}
final class TestURLSession {
  static var instances = [TestURLSession]()
  var tasks = [TestURLSessionDataTask]()
  var invalidated = false
  init(configuration: TestURLSessionConfiguration, delegate: Any?, delegateQueue: OperationQueue?) {
    Self.instances.append(self)
  }
  func dataTask(with request: URLRequest, completionHandler: @escaping (Data?, URLResponse?, Error?) -> Void) -> TestURLSessionDataTask {
    precondition(!invalidated, "A resumed coordinator attempted to reuse an invalidated session")
    let task = TestURLSessionDataTask(request: request, completion: completionHandler)
    tasks.append(task)
    return task
  }
  func invalidateAndCancel() {
    invalidated = true
    tasks.forEach { $0.cancel() }
  }
}
final class TestURLSessionDataTask {
  let request: URLRequest
  let completion: (Data?, URLResponse?, Error?) -> Void
  var resumed = false
  var canceled = false
  init(request: URLRequest, completion: @escaping (Data?, URLResponse?, Error?) -> Void) {
    self.request = request; self.completion = completion
  }
  func resume() { resumed = true }
  func cancel() { canceled = true }
  // Intentionally deliver completions even after cancellation, as URLSession can.
  // presence "echo": a server that keeps whatever presence the phone sent (the deployed server).
  func reply(status: Int = 200, accepted: Bool = true, presence: String? = "echo") {
    var json: [String: Any] = ["success": status == 200, "accepted": accepted]
    let sent = ((try? JSONSerialization.jsonObject(with: request.httpBody ?? Data())) as? [String: Any])?["presence"] as? [String: Any]
    if let mode = presence == "echo" ? sent?["mode"] as? String : presence { json["presence"] = mode }
    let data = try! JSONSerialization.data(withJSONObject: json)
    let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)
    completion(data, response, nil)
  }
}

enum TestKeychain {
  static let ownerA = String(repeating: "a", count: 64)
  static let ownerB = String(repeating: "b", count: 64)
  static var token: String? = ownerA
  static func copyMatching(_ query: CFDictionary, _ result: UnsafeMutablePointer<CFTypeRef?>?) -> OSStatus {
    guard let token else { return errSecItemNotFound }
    result?.pointee = Data(token.utf8) as CFData
    return errSecSuccess
  }
  @discardableResult static func delete(_ query: CFDictionary) -> OSStatus { token = nil; return errSecSuccess }
}

final class TestDispatchQueue {
  static let main = TestDispatchQueue()
  var immediate = [() -> Void]()
  var delayed = [DispatchWorkItem]()
  func async(_ block: @escaping () -> Void) { immediate.append(block) }
  func asyncAfter(deadline: DispatchTime, execute work: DispatchWorkItem) { delayed.append(work) }
  func drain() {
    while !immediate.isEmpty {
      let batch = immediate; immediate = []
      batch.forEach { $0() }
    }
  }
  func fireTimers() {
    let batch = delayed; delayed = []
    batch.forEach { $0.perform() }
    drain()
  }
}

final class MargotLocationPushProbe {
  static let shared = MargotLocationPushProbe()
  func refreshIfNeeded() {}
  func sync(visible: Bool, token: String?) {}
}

@main
struct LocationRelaunchTests {
  static var checks = 0
  static let visibleKey = "margot.background-location.visible"
  static let suspendedKey = "margot.background-location.server-suspended"
  static let pendingKey = "margot.background-location.pending"
  static let memberKey = "margot.background-location.member-id"

  static func expect(_ value: @autoclosure () -> Bool, _ message: String) {
    checks += 1
    guard value() else {
      fputs("FAIL: \(message)\n", stderr)
      exit(1)
    }
  }
  static func value<T>(_ name: String, in coordinator: LocationRelaunchCoordinator, as type: T.Type) -> T? {
    Mirror(reflecting: coordinator).children.first(where: { $0.label == name })?.value as? T
  }
  static func fix(age: TimeInterval = 0, latitude: Double = 38) -> CLLocation {
    CLLocation(coordinate: CLLocationCoordinate2D(latitude: latitude, longitude: -27),
      altitude: 0, horizontalAccuracy: 10, verticalAccuracy: -1,
      timestamp: Date().addingTimeInterval(-age))
  }
  static func reset() {
    TestDispatchQueue.main.immediate = []; TestDispatchQueue.main.delayed = []
    TestURLSession.instances = []; TestApplication.shared.active = []
    TestLocationManager.servicesEnabled = true
    TestKeychain.token = TestKeychain.ownerA
    TestClock.elapsedNow = 100_000
    TestUserDefaults.standard.values = [visibleKey: true]
  }
  static func started() -> (LocationRelaunchCoordinator, TestLocationManager) {
    reset()
    let coordinator = LocationRelaunchCoordinator()
    let manager = TestLocationManager.latest!
    coordinator.start()
    expect(manager.updating, "Authorized startup should collect")
    return (coordinator, manager)
  }
  static func sendFix(_ coordinator: LocationRelaunchCoordinator, _ manager: TestLocationManager, latitude: Double = 38) {
    coordinator.locationManager(manager, didUpdateLocations: [fix(latitude: latitude)])
  }
  static func deny(_ coordinator: LocationRelaunchCoordinator, _ manager: TestLocationManager) {
    manager.authorizationStatus = .denied
    coordinator.locationManager(manager, didFailWithError: CLError(.denied))
  }

  static func testDenialResumesAndRejectsOldCompletion() {
    let (coordinator, manager) = started()
    sendFix(coordinator, manager)
    let session = TestURLSession.instances.last!
    let oldTask = session.tasks.last!
    expect(oldTask.resumed, "Initial upload should start")
    let oldLocation = fix()
    manager.location = oldLocation
    deny(coordinator, manager)
    expect(!manager.updating && !manager.visits && !manager.significant, "Denial must stop every sensor")
    expect(oldTask.canceled, "Denial must cancel the in-flight upload")
    expect(!session.invalidated, "Temporary denial must retain a usable session")
    expect(TestApplication.shared.active.isEmpty, "Pause must release its background task")
    expect(TestUserDefaults.standard.object(forKey: pendingKey) == nil, "Pause must discard persisted pending coordinates")
    sendFix(coordinator, manager)
    expect(session.tasks.count == 1, "Queued locations cannot upload while denied")

    manager.authorizationStatus = .authorizedAlways
    TestClock.elapsedNow += 6_000
    coordinator.locationManagerDidChangeAuthorization(manager)
    expect(manager.updating && manager.visits && manager.significant, "Restored Always must restart the same manager")
    expect(session.tasks.count == 1, "Restoring permission must not upload a pre-pause cached sample")
    coordinator.locationManager(manager, didUpdateLocations: [oldLocation])
    expect(session.tasks.count == 1, "Delayed pre-resume samples must remain rejected")
    sendFix(coordinator, manager, latitude: 38.001)
    expect(session.tasks.count == 2 && TestURLSession.instances.count == 1, "Resume must reuse the session and upload a fresh sample")
    let newTask = session.tasks.last!
    oldTask.reply(status: 401)
    TestDispatchQueue.main.drain()
    expect(TestKeychain.token == TestKeychain.ownerA, "Canceled old 401 must not delete the current credential")
    expect(value("sending", in: coordinator, as: Bool.self) == true, "Old completion must not clear resumed upload state")
    expect(!newTask.canceled && !session.invalidated, "Old completion must not stop resumed work")
    expect(TestApplication.shared.active.count == 1, "Old completion must not end the resumed background task")
    newTask.reply()
    TestDispatchQueue.main.drain()
    expect(value("sending", in: coordinator, as: Bool.self) == false, "Resumed upload should finish normally")
    expect(TestUserDefaults.standard.object(forKey: pendingKey) == nil, "Successful resumed upload clears its persisted sample")
    coordinator.stop()
  }

  static func testPendingRetryCannotEscapePause() {
    let (coordinator, manager) = started()
    sendFix(coordinator, manager)
    let session = TestURLSession.instances.last!
    session.tasks.last!.reply(status: 503)
    TestDispatchQueue.main.drain()
    expect(!TestDispatchQueue.main.delayed.isEmpty, "Failed upload must schedule a retry for this test")
    deny(coordinator, manager)
    expect(TestDispatchQueue.main.delayed.allSatisfy(\.isCancelled), "Pause must cancel every pending retry")
    TestClock.elapsedNow += 60_000
    TestDispatchQueue.main.fireTimers()
    expect(session.tasks.count == 1, "Canceled retry must not send while paused")
    coordinator.stop()
  }

  static func testResumeGates() {
    let gates: [(String, (TestLocationManager) -> Void)] = [
      ("global services", { _ in TestLocationManager.servicesEnabled = false }),
      ("WhenInUse", { $0.authorizationStatus = .authorizedWhenInUse }),
      ("visibility", { _ in TestUserDefaults.standard.set(false, forKey: visibleKey) }),
      ("server suspension", { _ in TestUserDefaults.standard.set(true, forKey: suspendedKey) }),
      ("missing token", { _ in TestKeychain.token = nil })
    ]
    for (name, apply) in gates {
      let (coordinator, manager) = started()
      deny(coordinator, manager)
      manager.authorizationStatus = .authorizedAlways
      apply(manager)
      coordinator.locationManagerDidChangeAuthorization(manager)
      coordinator.start()
      sendFix(coordinator, manager)
      expect(!manager.updating, "Resume must respect \(name)")
      expect(TestURLSession.instances.flatMap(\.tasks).isEmpty, "No upload is allowed without \(name)")
      coordinator.stop()
    }
  }

  static func testServicesRestorationAndTerminalHandoff() {
    let (coordinator, manager) = started()
    TestLocationManager.servicesEnabled = false
    coordinator.locationManager(manager, didFailWithError: CLError(.denied))
    expect(!manager.updating, "Global services failure must pause collection")
    TestLocationManager.servicesEnabled = true
    coordinator.locationManagerDidChangeAuthorization(manager)
    expect(manager.updating, "Restoring services with Always must resume collection")
    sendFix(coordinator, manager)
    let session = TestURLSession.instances.last!
    let task = session.tasks.last!
    coordinator.stop(preserveWakeMonitoring: true)
    expect(!manager.updating && manager.visits && manager.significant, "Plugin handoff must preserve wake monitoring")
    expect(session.invalidated && task.canceled, "Terminal stop must invalidate networking")
    let starts = manager.starts
    coordinator.start()
    coordinator.locationManagerDidChangeAuthorization(manager)
    sendFix(coordinator, manager)
    task.reply(status: 401)
    TestDispatchQueue.main.drain()
    expect(manager.starts == starts && !manager.updating, "Terminal handoff must remain irreversible")
    expect(TestKeychain.token == TestKeychain.ownerA, "Completion after terminal handoff must not delete the owner's token")
  }

  static func testTokenUnavailableOrChangedDuringCompletion() {
    for replacement in [Optional<String>.none, TestKeychain.ownerB] {
      let (coordinator, manager) = started()
      sendFix(coordinator, manager)
      let session = TestURLSession.instances.last!
      let oldTask = session.tasks.last!
      TestKeychain.token = replacement
      oldTask.reply(status: 401)
      TestDispatchQueue.main.drain()
      expect(TestKeychain.token == replacement, "An unconfirmed old token response must not delete the current credential")
      expect(value("sending", in: coordinator, as: Bool.self) == false, "Unconfirmed token response must release sending state")
      expect(TestApplication.shared.active.isEmpty, "Unconfirmed token response must release the background task")
      expect(manager.updating && !session.invalidated, "Temporary Keychain failure must not terminally stop recovery")
      if replacement == nil { TestKeychain.token = TestKeychain.ownerA }
      TestClock.elapsedNow += 6_000
      sendFix(coordinator, manager, latitude: 38.002)
      expect(session.tasks.count == 2, "A fresh sample must upload when the current credential becomes available")
      expect(session.tasks.last!.request.value(forHTTPHeaderField: "Authorization") == "Bearer \(TestKeychain.token!)",
        "Resumed upload must authenticate only as the current owner")
      coordinator.stop()
    }
  }

  // Presence: stationary is a state that lasts on the server; the phone stops GPS and arms a geofence.
  final class Run {
    let coordinator: LocationRelaunchCoordinator
    let manager: TestLocationManager
    let base = Date().timeIntervalSince1970 * 1000
    var replied = 0
    init() {
      (coordinator, manager) = LocationRelaunchTests.started()
      TestApplication.shared.applicationState = .background
    }
    var uploads: [TestURLSessionDataTask] { TestURLSession.instances.flatMap(\.tasks) }
    func body(_ task: TestURLSessionDataTask) -> [String: Any] {
      (try? JSONSerialization.jsonObject(with: task.request.httpBody ?? Data())) as? [String: Any] ?? [:]
    }
    func presence(_ task: TestURLSessionDataTask) -> String? { (body(task)["presence"] as? [String: Any])?["mode"] as? String }
    var serverPresence: String? = "echo"
    func replyAll(accepted: Bool = true) {
      let tasks = uploads
      while replied < tasks.count { tasks[replied].reply(accepted: accepted, presence: serverPresence); replied += 1 }
      TestDispatchQueue.main.drain()
    }
    func at(_ seconds: Double) { TestClock.elapsedNow = seconds * 1000; TestClock.wall = base + seconds * 1000 }
    func fix(_ seconds: Double, x metres: Double = 0, accuracy: Double = 10, speed: Double = 0, reply: Bool = true) {
      at(seconds)
      let location = CLLocation(coordinate: .init(latitude: 38, longitude: -27 + metres / 87_620), altitude: 0,
        horizontalAccuracy: accuracy, verticalAccuracy: -1, course: -1, speed: speed,
        timestamp: Date(timeIntervalSince1970: TestClock.wall! / 1000))
      coordinator.locationManager(manager, didUpdateLocations: [location])
      TestDispatchQueue.main.drain()
      if reply { replyAll() }
    }
    var wakeRegion: CLCircularRegion? {
      manager.monitoredRegions.first { $0.identifier == LocationPolicy.wakeRegionIdentifier } as? CLCircularRegion
    }
    var precise: Bool { manager.desiredAccuracy == kCLLocationAccuracyNearestTenMeters && manager.distanceFilter == kCLDistanceFilterNone }
    var cheap: Bool { manager.desiredAccuracy == kCLLocationAccuracyHundredMeters && manager.distanceFilter == 50 }
    func finish() { coordinator.stop(); TestClock.wall = nil }
  }

  static func becomeStationary(_ run: Run, from: Double = 0) {
    for t in stride(from: from, through: from + 120, by: 30) { run.fix(t) }
  }

  static func testPresenceStationary() {
    let run = Run()
    becomeStationary(run)
    let sent = run.uploads.last!
    expect(run.presence(sent) == "stationary", "After 2 still minutes one sample says stationary")
    let presence = run.body(sent)["presence"] as? [String: Any]
    expect(presence?["ttl_s"] as? Int == StationaryLocationMonitor.ttlWithWakeRegion
      && presence?["radius_m"] as? Int == 150, "Stationary with a geofence asks for a long validity")
    expect(run.cheap, "Stationary in background: no GPS, only Wi-Fi/cell")
    expect(run.wakeRegion?.radius == 150 && run.wakeRegion?.notifyOnExit == true, "A 150 m wake geofence is armed")
    expect(run.manager.updating && run.manager.significant && run.manager.visits, "Wake services stay armed")
    let count = run.uploads.count
    for t in stride(from: 150.0, through: 600, by: 30) { run.fix(t, x: 20, accuracy: 60) }
    expect(run.uploads.count == count, "Stationary: ordinary fixes are not uploaded")
    run.at(781)
    TestDispatchQueue.main.fireTimers()
    let renewal = run.uploads.last!
    expect(run.uploads.count == count + 1 && run.body(renewal)["presence_only"] as? Bool == true
      && run.presence(renewal) == "stationary", "Every 10 min the presence is renewed without GPS")
    expect(run.cheap, "Renewal never wakes GPS")
    run.replyAll(accepted: false)
    expect(run.precise && run.wakeRegion == nil, "A rejected renewal measures again (precise, no geofence)")
    run.finish()
  }

  static func testPresenceLeaving() {
    for exit in ["walk", "far", "geofence", "jitter"] {
      let run = Run()
      becomeStationary(run)
      let count = run.uploads.count
      switch exit {
      case "walk":
        run.fix(200, x: 30, accuracy: 8, speed: 1.6, reply: false)
        expect(run.cheap, "Slow shuffling inside a bar does not leave")
        run.fix(210, x: 45, accuracy: 8, speed: 2.4, reply: false)
        expect(run.precise && run.wakeRegion == nil, "A reliable walking fix leaves stationary")
        expect(run.uploads.count == count + 1 && run.presence(run.uploads.last!) == "moving", "Leaving uploads a moving fix")
      case "far":
        run.fix(200, x: 140, accuracy: 65, reply: false)
        expect(run.precise && run.presence(run.uploads.last!) == "moving", "A Wi-Fi fix 140 m away leaves stationary")
      case "geofence":
        run.coordinator.locationManager(run.manager, didExitRegion: run.wakeRegion!)
        TestDispatchQueue.main.drain()
        expect(run.precise && run.wakeRegion == nil, "Geofence exit: precise again")
        expect(run.body(run.uploads.last!)["presence_only"] as? Bool == true && run.presence(run.uploads.last!) == "moving",
          "Geofence exit clears the server presence at once")
      default:
        // Indoor Wi-Fi jitter of 60 m with 40 m accuracy is not leaving.
        for (i, t) in stride(from: 150.0, through: 900, by: 30).enumerated() { run.fix(t, x: i % 2 == 0 ? 0 : 60, accuracy: 40) }
        expect(run.cheap && run.wakeRegion != nil, "Indoor jitter keeps the stationary presence")
      }
      run.finish()
    }
  }

  static func testPresenceTransport() {
    // Bus at 36 km/h with a 40 s stop: never stationary, keeps uploading.
    let bus = Run()
    var x = 0.0
    for t in stride(from: 0.0, through: 600, by: 5) {
      let stopped = t >= 200 && t < 240
      if !stopped { x += 50 }
      bus.fix(t, x: x, accuracy: 8, speed: stopped ? 0 : 10)
    }
    expect(bus.precise && bus.wakeRegion == nil, "A bus with a short stop never goes stationary")
    expect(bus.uploads.filter { bus.presence($0) == "stationary" }.isEmpty, "No stationary presence on a moving bus")
    expect(bus.uploads.count >= 20, "A moving bus keeps uploading (\(bus.uploads.count))")
    bus.finish()
    // Traffic jam: 3 min still, then 50 km/h again.
    let jam = Run()
    becomeStationary(jam)
    expect(jam.cheap, "A long jam looks stationary")
    jam.fix(200, x: 20, accuracy: 8, speed: 14, reply: false)
    expect(jam.precise && jam.presence(jam.uploads.last!) == "moving", "Moving again leaves stationary at once")
    jam.finish()
  }

  // A server that does not keep the stationary presence (table missing, not a tester, switched
  // off): the phone must never stop uploading, otherwise the member vanishes after 10 min.
  static func testPresenceNotKeptByServer() {
    let run = Run()
    run.serverPresence = nil
    becomeStationary(run)
    expect(run.precise && run.wakeRegion == nil, "Server without presence: stays precise, no geofence")
    let count = run.uploads.count
    for t in stride(from: 150.0, through: 900, by: 30) { run.fix(t) }
    expect(run.uploads.count >= count + 3, "Server without presence: keeps uploading as before (\(run.uploads.count - count))")
    expect(run.uploads.suffix(3).allSatisfy { run.presence($0) == "moving" }, "and stops claiming stationary for a while")
    run.at(1500)
    TestDispatchQueue.main.fireTimers()
    expect(run.uploads.filter { run.body($0)["presence_only"] as? Bool == true }.isEmpty, "No renewals without a confirmed presence")
    run.finish()
    // The server answers "moving" (member not in the rollout): same.
    let other = Run()
    other.serverPresence = "moving"
    becomeStationary(other)
    expect(other.precise && other.wakeRegion == nil, "Server answering moving: stays precise")
    other.finish()
  }

  static func main() {
    testPresenceNotKeptByServer()
    testPresenceStationary()
    testPresenceLeaving()
    testPresenceTransport()
    testDenialResumesAndRejectsOldCompletion()
    testPendingRetryCannotEscapePause()
    testResumeGates()
    testServicesRestorationAndTerminalHandoff()
    testTokenUnavailableOrChangedDuringCompletion()
    print("iOS coordinator pause/resume: \(checks) behavioral checks passed (fake platform adapters; no network)")
  }
}
