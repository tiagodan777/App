import CoreLocation
import Foundation
import OSLog
import Security
import UIKit

// Recupera o serviço nativo no arranque do processo, sem depender do WebView.
// O BackgroundLocationPlugin assume o controlo quando fica disponível.
final class LocationRelaunchCoordinator: NSObject, CLLocationManagerDelegate {
  private let endpoint = URL(
    string: "https://margot-app.com/background-location-update/"
  )!

  /*
   * Têm de ser exatamente os mesmos identificadores
   * usados pelo BackgroundLocationPlugin.swift.
   */
  private let keychainService = "com.margot.background-location"
  private let keychainAccount = "background-token"
  private let visibilityKey = "margot.background-location.visible"
  private let pendingLocationKey = "margot.background-location.pending"
  private let suspendedKey = "margot.background-location.server-suspended"

  private let policy = LocationPolicy()
  private lazy var stationaryMonitor: StationaryLocationMonitor = {
    let monitor = StationaryLocationMonitor(manager: manager)
    monitor.onStationary = { [weak self] sample in self?.sendPresenceSample(sample) }
    monitor.onMoving = { [weak self] location in self?.presenceBecameMoving(location) }
    monitor.onRenew = { [weak self] presence in self?.sendPresenceOnly(presence) }
    return monitor
  }()
  private var presenceSample: CLLocation?
  private var presenceRetry: DispatchWorkItem?
  private let retryDelays: [TimeInterval] = [2, 5, 10]
  private let manager = CLLocationManager()

  private lazy var session: URLSession = {
    let configuration = URLSessionConfiguration.default
    configuration.timeoutIntervalForRequest = 15
    configuration.timeoutIntervalForResource = 20
    configuration.waitsForConnectivity = false
    configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
    return URLSession(configuration: configuration, delegate:LocationUploadRedirectDelegate.shared, delegateQueue:nil)
  }()

  private let logger = Logger(
    subsystem: "com.margot.app",
    category: "LocationRecovery"
  )

  private var loggedFirstFix = false
  private var sending = false
  private var uploadTask: URLSessionDataTask?
  private var stopped = false
  private var paused = false
  private var sendGeneration = 0
  private var acceptLocationsAfter = Date.distantPast
  private var pendingLocation: CLLocation?
  private var lastSentLocation: CLLocation?
  private var lastSentAt = Date.distantPast
  private var retryAttempt = 0
  private var retryWorkItem: DispatchWorkItem?
  private var backgroundTask: UIBackgroundTaskIdentifier = .invalid

  override init() {
    super.init()
    policy.restore()
    NotificationCenter.default.addObserver(
      self, selector:#selector(protectedDataBecameAvailable),
      name:UIApplication.protectedDataDidBecomeAvailableNotification, object:nil
    )
    NotificationCenter.default.addObserver(
      self, selector:#selector(powerStateDidChange),
      name:.NSProcessInfoPowerStateDidChange, object:nil
    )
    manager.delegate = self
    manager.desiredAccuracy = kCLLocationAccuracyNearestTenMeters

    /*
     * Depois de o significant-change service nos relançar,
     * queremos voltar ao comportamento normal da Margot:
     * receber também deslocações curtas.
     */
    manager.distanceFilter = kCLDistanceFilterNone
    manager.activityType = .other
    manager.pausesLocationUpdatesAutomatically = false
    manager.showsBackgroundLocationIndicator = false
  }

  deinit { NotificationCenter.default.removeObserver(self) }

  @objc private func protectedDataBecameAvailable() { start() }

  @objc private func powerStateDidChange() {
    DispatchQueue.main.async { [weak self] in
      guard let self = self, !self.stopped,
        !ProcessInfo.processInfo.isLowPowerModeEnabled else { return }
      if self.manager.location.map({ self.isUsableLocation($0, maxAge: 90) }) != true {
        self.manager.stopUpdatingLocation()
      }
      self.start()
    }
  }

  func start() {
    guard !stopped else { return }

    // Só recuperamos a recolha com as condições já exigidas pela Margot.
    // A validade da credencial continua a ser verificada pelo servidor.
    let visible = readVisibility()
    let hasToken = readToken() != nil
    let servicesEnabled = CLLocationManager.locationServicesEnabled()
    let alwaysAllowed = manager.authorizationStatus == .authorizedAlways

    guard visible, hasToken, servicesEnabled, alwaysAllowed,
      !UserDefaults.standard.bool(forKey:suspendedKey) else {
      pause()
      logger.notice("scene-recovery-1: bootstrap skipped; visible=\(visible, privacy: .public) credential=\(hasToken, privacy: .public) services=\(servicesEnabled, privacy: .public) always=\(alwaysAllowed, privacy: .public)")
      return
    }

    if paused { acceptLocationsAfter = Date() }
    paused = false
    logger.notice("scene-recovery-1: native location start requested")
    MargotLocationPushProbe.shared.refreshIfNeeded()

    // Retoma a recolha normal antes de o WebView estar disponível.
    manager.allowsBackgroundLocationUpdates = true
    manager.startUpdatingLocation()
    manager.startMonitoringVisits()

    if CLLocationManager.significantLocationChangeMonitoringAvailable() {
      /*
       * A Apple exige que este serviço seja iniciado novamente
       * depois de um relaunch causado por localização.
       */
      manager.startMonitoringSignificantLocationChanges()
    }

    /*
     * Segundo a documentação da Apple, quando somos relançados
     * por significant location change, manager.location pode já
     * conter o evento que provocou o relaunch.
     *
     * Só o usamos se for realmente recente.
     */
    if let location = manager.location,
      isUsableLocation(location, maxAge: 90)
    {
      considerSending(location, force: true)
      return
    }

    /*
     * Se havia uma posição que ficou pendente por uma falha
     * de rede muito recente, ainda podemos tentar recuperá-la.
     */
    if let pending = readPendingLocation(maxAge: 90) {
      considerSending(pending, force: true)
    }
  }

  func stop(preserveWakeMonitoring: Bool = false) {
    guard !stopped else { return }

    stopped = true
    sendGeneration &+= 1
    retryWorkItem?.cancel()
    retryWorkItem = nil
    uploadTask?.cancel()
    uploadTask = nil
    sending = false
    stationaryMonitor.reset()
    manager.stopUpdatingLocation()

    if !preserveWakeMonitoring {
      manager.stopMonitoringSignificantLocationChanges()
      manager.stopMonitoringVisits()
      disarmWakeRegion()
    }

    manager.allowsBackgroundLocationUpdates = false
    pendingLocation = nil
    endBackgroundTask()
    session.invalidateAndCancel()
  }

  private var collectionAuthorized: Bool {
    return CLLocationManager.locationServicesEnabled()
      && manager.authorizationStatus == .authorizedAlways
      && readVisibility()
      && !UserDefaults.standard.bool(forKey:suspendedKey)
  }

  // Permissions and global services can be restored in this same process.
  // Only stop() relinquishes ownership and invalidates the reusable session.
  private func pause() {
    guard !stopped else { return }
    paused = true
    stationaryMonitor.reset()
    policy.resetRestEvidence()
    sendGeneration &+= 1
    retryWorkItem?.cancel()
    retryWorkItem = nil
    uploadTask?.cancel()
    uploadTask = nil
    sending = false
    manager.stopUpdatingLocation()
    manager.stopMonitoringSignificantLocationChanges()
    manager.stopMonitoringVisits()
    manager.allowsBackgroundLocationUpdates = false
    pendingLocation = nil
    retryAttempt = 0
    disarmWakeRegion()
    deletePendingLocation()
    endBackgroundTask()
  }

  func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
    start()
  }

  func locationManager(
    _ manager: CLLocationManager,
    didUpdateLocations locations: [CLLocation]
  ) {
    guard !stopped, !paused else { return }
    guard collectionAuthorized else { pause(); return }
    guard readToken() != nil else { return }
    MargotLocationPushProbe.shared.refreshIfNeeded()

    let validLocations = locations.sorted {
      $0.timestamp < $1.timestamp
    }.filter {
      guard $0.timestamp >= acceptLocationsAfter else { return false }
      let fix = LocationPolicy.fix($0)
      let now = LocationPolicy.wallNow
      return policy.observe(fix, now, LocationPolicy.elapsedNow)
    }

    guard let location = validLocations.last else { return }
    for accepted in validLocations {
      stationaryMonitor.observe(LocationPolicy.fix(accepted), location: accepted,
        background: UIApplication.shared.applicationState != .active)
    }

    if !loggedFirstFix {
      loggedFirstFix = true
      logger.notice("scene-recovery-1: first usable native location received")
    }

    considerSending(location, force: false)
  }

  // Relaunched because the member left the wake-up circle (see BackgroundLocationPlugin).
  func locationManager(_ manager: CLLocationManager, didExitRegion region: CLRegion) {
    guard !stopped, region.identifier == LocationPolicy.wakeRegionIdentifier else { return }
    start()
    stationaryMonitor.regionExited()
  }

  private func sendPresenceSample(_ sample: CLLocation) {
    presenceSample = sample
    attemptPresenceSample()
  }

  private func attemptPresenceSample() {
    presenceRetry?.cancel()
    presenceRetry = nil
    guard !stopped, !paused, let sample = presenceSample else { return }
    guard isUsableLocation(sample, maxAge: 90), stationaryMonitor.awaitingConfirmation else {
      presenceSample = nil
      return
    }
    if sending { return } // finishSend retries.
    if policy.shouldSend(LocationPolicy.fix(sample), LocationPolicy.wallNow, LocationPolicy.elapsedNow,
                         force: true, resting: false) {
      presenceSample = nil
      performSend(sample)
      return
    }
    let work = DispatchWorkItem { [weak self] in self?.attemptPresenceSample() }
    presenceRetry = work
    DispatchQueue.main.asyncAfter(deadline: .now() + 6, execute: work)
  }

  private func presenceBecameMoving(_ location: CLLocation?) {
    presenceSample = nil
    presenceRetry?.cancel()
    presenceRetry = nil
    if let location, isUsableLocation(location, maxAge: 90) {
      considerSending(location, force: true)
    } else {
      sendPresenceOnly(["mode": "moving"])
    }
  }

  private func sendPresenceOnly(_ presence: [String: Any]) {
    guard !stopped, !paused, collectionAuthorized, let token = readToken() else { return }
    let payload: [String: Any] = ["presence_only": true, "presence": presence, "active": true,
                                  "visible": true, "app_state": "background", "token": token]
    guard let body = try? JSONSerialization.data(withJSONObject: payload) else { return }
    var request = URLRequest(url: endpoint)
    request.httpMethod = "POST"
    request.httpBody = body
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    let stationary = (presence["mode"] as? String) == "stationary"
    session.dataTask(with: request) { [weak self] data, response, error in
      let reply = LocationUploadReply(data: data, statusCode: (response as? HTTPURLResponse)?.statusCode, error: error)
      DispatchQueue.main.async {
        guard let self, !self.stopped else { return }
        if stationary && reply.success && !reply.accepted { self.stationaryMonitor.renewalRejected() }
      }
    }.resume()
  }

  func locationManager(_ manager: CLLocationManager, monitoringDidFailFor region: CLRegion?,
                       withError error: Error) { }

  private func disarmWakeRegion() {
    for region in manager.monitoredRegions where region.identifier == LocationPolicy.wakeRegionIdentifier {
      manager.stopMonitoring(for: region)
    }
  }

  func locationManager(_ manager: CLLocationManager, didVisit visit: CLVisit) {
    guard !stopped, readVisibility() else { return }

    // Visit timestamps describe historical arrival/departure;
    // standard updates supply a fresh fix.
  }

  func locationManager(
    _ manager: CLLocationManager,
    didFailWithError error: Error
  ) {
    guard !stopped else { return }

    let locationError = error as? CLError

    if locationError?.code == .denied {
      pause()
      return
    }

    /*
     * locationUnknown é um erro transitório e Core Location
     * volta a tentar sozinho.
     */
    if locationError?.code != .locationUnknown {
      print("[MARGOT LOCATION RELAUNCH] " + error.localizedDescription)
    }
  }

  private func considerSending(_ location: CLLocation, force: Bool) {
    guard !stopped, !paused else { return }
    guard collectionAuthorized else { pause(); return }
    guard readToken() != nil, isUsableLocation(location, maxAge: 90) else { return }

    // Stationary: the server keeps the presence; ordinary fixes are not uploaded (renewals are).
    if stationaryMonitor.isResting && !force { return }

    // Keep the newest fix while an upload/backoff is pending,
    // even when it cannot be sent yet.
    if pendingLocation != nil || sending {
      pendingLocation = newest(location, pendingLocation)
    }

    guard policy.shouldSend(
      LocationPolicy.fix(location),
      LocationPolicy.wallNow,
      LocationPolicy.elapsedNow,
      force: force, resting: false
    ) else {
      return
    }

    if sending {
      pendingLocation = newest(location, pendingLocation)
      savePendingLocation(pendingLocation ?? location)
      return
    }

    performSend(location)
  }

  private func performSend(_ location: CLLocation) {
    guard !stopped, !paused else { return }
    guard collectionAuthorized else { pause(); return }
    guard !sending, let token = readToken(),
      isUsableLocation(location, maxAge: 90) else { return }

    guard policy.shouldSend(
      LocationPolicy.fix(location),
      LocationPolicy.wallNow,
      LocationPolicy.elapsedNow,
      force: true, resting: false
    ) else {
      return
    }

    policy.attempted(LocationPolicy.elapsedNow)
    sending = true
    savePendingLocation(location)
    beginBackgroundTask()

    let payload: [String: Any] = [
      "latitude": location.coordinate.latitude,
      "longitude": location.coordinate.longitude,
      "accuracy": location.horizontalAccuracy,
      "timestamp": location.timestamp.timeIntervalSince1970 * 1000,
      "active": true,
      "visible": true,
      "token": token,
      "app_state": "background",
      "location_policy_version": 1,
      "presence": stationaryMonitor.presencePayload,
    ]
    let sentStationary = (payload["presence"] as? [String: Any])?["mode"] as? String == "stationary"

    guard let body = try? JSONSerialization.data(withJSONObject: payload) else {
      sending = false
      endBackgroundTask()
      return
    }

    var request = URLRequest(url: endpoint)
    request.httpMethod = "POST"
    request.httpBody = body
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")

    let generation = sendGeneration
    uploadTask = session.dataTask(with: request) { [weak self] data, response, error in
      let statusCode = (response as? HTTPURLResponse)?.statusCode

      DispatchQueue.main.async {
        guard let self = self, !self.stopped,
          self.sendGeneration == generation else { return }
        guard self.collectionAuthorized else { self.pause(); return }
        self.uploadTask = nil
        self.sending = false
        guard self.readToken() == token else {
          self.endBackgroundTask()
          return
        }
        let reply = LocationUploadReply(data:data,statusCode:statusCode,error:error)
        if reply.accepted && sentStationary {
          self.stationaryMonitor.presenceAccepted(serverPresence: reply.presence, background: true)
        }
        self.finishSend(location, reply:reply, error:error)
      }
    }
    uploadTask?.resume()
  }

  private func finishSend(
    _ location: CLLocation,
    reply: LocationUploadReply,
    error: Error?
  ) {
    guard !stopped else { return }
    let statusCode = reply.statusCode
    sending = false
    logger.notice("scene-recovery-1: upload HTTP status \(statusCode ?? 0, privacy: .public)")

    if reply.success && !reply.accepted {
      if reply.reason == "authorization_revoked" {
        deleteToken()
        deletePendingLocation()
        stop()
        return
      }
      policy.discarded(LocationPolicy.fix(location),LocationPolicy.elapsedNow)
      pendingLocation = nil
      retryAttempt = 0
      deletePendingLocation()
      endBackgroundTask()
      logger.notice("scene-recovery-2: sample not accepted")
      if reply.reason == "collection_disabled" {
        UserDefaults.standard.set(true,forKey:suspendedKey)
        MargotLocationPushProbe.shared.sync(visible:false,token:nil)
        stop()
      }
      return
    }

    policy.completed(LocationPolicy.fix(location),LocationPolicy.elapsedNow,success:reply.accepted)

    if statusCode == 401 {
      deleteToken()
      deletePendingLocation()
      endBackgroundTask()
      stop()
      return
    }

    if reply.accepted {
      lastSentAt = Date()
      lastSentLocation = location
      retryAttempt = 0
      retryWorkItem?.cancel()
      retryWorkItem = nil
      deletePendingLocation()
    } else {
      pendingLocation = newest(location, pendingLocation)
      savePendingLocation(pendingLocation ?? location)
      scheduleRetry()

      if let error = error {
        print("[MARGOT LOCATION RELAUNCH] " + error.localizedDescription)
      } else if let statusCode = statusCode {
        print("[MARGOT LOCATION RELAUNCH] HTTP \(statusCode)")
      }
    }

    endBackgroundTask()

    if presenceSample != nil {
      attemptPresenceSample()
      return
    }

    if let pending = pendingLocation,
      isUsableLocation(pending, maxAge: 90),
      reply.accepted
    {
      pendingLocation = nil
      considerSending(pending, force: false)
    }
  }

  private func scheduleRetry() {
    guard !stopped, !paused, collectionAuthorized, readToken() != nil,
      retryWorkItem == nil,
      let location = pendingLocation,
      isUsableLocation(location, maxAge: 90)
    else {
      return
    }

    let delayIndex = min(retryAttempt, retryDelays.count - 1)
    let delay = max(
      retryDelays[delayIndex],
      policy.retryDelay(LocationPolicy.elapsedNow) / 1000
    )

    retryAttempt = min(retryAttempt + 1, retryDelays.count)

    let workItem = DispatchWorkItem { [weak self] in
      guard let self = self, !self.stopped, !self.paused else { return }

      self.retryWorkItem = nil

      guard let location = self.pendingLocation,
        self.isUsableLocation(location, maxAge: 90)
      else {
        self.pendingLocation = nil
        self.deletePendingLocation()
        return
      }

      self.performSend(location)
    }

    retryWorkItem = workItem
    DispatchQueue.main.asyncAfter(
      deadline: .now() + delay,
      execute: workItem
    )
  }

  private func newest(
    _ first: CLLocation,
    _ second: CLLocation?
  ) -> CLLocation {
    guard let second = second else { return first }
    return first.timestamp >= second.timestamp ? first : second
  }

  private func isUsableLocation(
    _ location: CLLocation,
    maxAge: TimeInterval
  ) -> Bool {
    return location.timestamp >= acceptLocationsAfter && LocationPolicy.usable(
      LocationPolicy.fix(location),
      LocationPolicy.wallNow
    ) && -location.timestamp.timeIntervalSinceNow <= maxAge
  }

  private func beginBackgroundTask() {
    guard backgroundTask == .invalid else { return }

    backgroundTask = UIApplication.shared.beginBackgroundTask(
      withName: "MargotLocationRelaunch"
    ) { [weak self] in
      self?.uploadTask?.cancel()
      self?.endBackgroundTask()
    }
  }

  private func endBackgroundTask() {
    guard backgroundTask != .invalid else { return }

    UIApplication.shared.endBackgroundTask(backgroundTask)
    backgroundTask = .invalid
  }

  private func readVisibility() -> Bool {
    guard UserDefaults.standard.object(forKey: visibilityKey) != nil else {
      return true
    }

    return UserDefaults.standard.bool(forKey: visibilityKey)
  }

  private func savePendingLocation(_ location: CLLocation) {
    let payload: [String: Any] = [
      "latitude": location.coordinate.latitude,
      "longitude": location.coordinate.longitude,
      "accuracy": location.horizontalAccuracy,
      "timestamp": location.timestamp.timeIntervalSince1970,
    ]

    UserDefaults.standard.set(payload, forKey: pendingLocationKey)
  }

  private func readPendingLocation(maxAge: TimeInterval) -> CLLocation? {
    guard let payload = UserDefaults.standard.dictionary(
      forKey: pendingLocationKey
    ),
      let latitude = payload["latitude"] as? Double,
      let longitude = payload["longitude"] as? Double,
      let accuracy = payload["accuracy"] as? Double,
      let timestamp = payload["timestamp"] as? Double
    else {
      return nil
    }

    let date = Date(timeIntervalSince1970: timestamp)

    guard abs(date.timeIntervalSinceNow) <= maxAge else {
      deletePendingLocation()
      return nil
    }

    return CLLocation(
      coordinate: CLLocationCoordinate2D(
        latitude: latitude,
        longitude: longitude
      ),
      altitude: 0,
      horizontalAccuracy: accuracy,
      verticalAccuracy: -1,
      timestamp: date
    )
  }

  private func deletePendingLocation() {
    UserDefaults.standard.removeObject(forKey: pendingLocationKey)
  }

  private func keychainQuery() -> [String: Any] {
    return [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: keychainService,
      kSecAttrAccount as String: keychainAccount,
    ]
  }

  private func readToken() -> String? {
    var query = keychainQuery()
    query[kSecReturnData as String] = true
    query[kSecMatchLimit as String] = kSecMatchLimitOne

    var result: CFTypeRef?

    guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
      let data = result as? Data,
      let token = String(data: data, encoding: .utf8)
    else {
      return nil
    }

    let cleanToken = token.trimmingCharacters(in: .whitespacesAndNewlines)

    guard cleanToken.range(
      of: "^[A-Fa-f0-9]{64}$",
      options: .regularExpression
    ) != nil else {
      return nil
    }

    return cleanToken
  }

  private func deleteToken() {
    UserDefaults.standard.removeObject(forKey:suspendedKey)
    UserDefaults.standard.removeObject(forKey:"margot.background-location.member-id")
    MargotLocationPushProbe.shared.sync(visible:false,token:nil)
    SecItemDelete(keychainQuery() as CFDictionary)
  }
}
