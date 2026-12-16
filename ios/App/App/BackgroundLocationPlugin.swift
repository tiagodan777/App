import Capacitor
import CoreLocation
import Foundation
import Network
import Security
import UIKit

@objc(BackgroundLocationPlugin)
public final class BackgroundLocationPlugin: CAPPlugin, CAPBridgedPlugin, CLLocationManagerDelegate
{
  public let identifier = "BackgroundLocationPlugin"
  public let jsName = "BackgroundLocation"

  public let pluginMethods: [CAPPluginMethod] = [
    CAPPluginMethod(name: "configure", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "getLocation", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "requestPermission", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "openSettings", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "setVisibility", returnType: CAPPluginReturnPromise),
  ]

  private let endpoint = URL(string: "https://margot-app.com/background-location-update/")!
  private let keychainService = "com.margot.background-location"
  private let keychainAccount = "background-token"
  private let pendingLocationKey = "margot.background-location.pending"
  private let visibilityKey = "margot.background-location.visible"
  private let memberKey = "margot.background-location.member-id"
  private let suspendedKey = "margot.background-location.server-suspended"
  // Keychain reads are IPC to securityd; didUpdateLocations used to do 2-4 per callback (~1 Hz).
  private var cachedToken: String?
  private var serverSuspended: Bool { UserDefaults.standard.bool(forKey:suspendedKey) }

  private var policy = LocationPolicy()
  private var standardRunning = false
  private lazy var stationaryMonitor: StationaryLocationMonitor = {
    let monitor = StationaryLocationMonitor(manager: manager)
    monitor.onStationary = { [weak self] sample in self?.sendPresenceSample(sample) }
    monitor.onMoving = { [weak self] location in self?.presenceBecameMoving(location) }
    monitor.onRenew = { [weak self] presence in self?.sendPresenceOnly(presence) }
    return monitor
  }()
  // The one sample that tells the server "stationary here"; retried until the upload policy allows it.
  private var presenceSample: CLLocation?
  private var presenceRetry: DispatchWorkItem?
  private let retryDelays: [TimeInterval] = [5, 15, 30, 60, 120]

  private var manager: CLLocationManager!
  private var monitoring = false
  private var sending = false
  private var sendGeneration: UInt = 0
  private var presenceVisible = true

  private var latestLocation: CLLocation?
  private var pendingLocation: CLLocation?
  private var retryLocation: CLLocation?

  private var hiddenSyncPending = false
  private var retryHidden = false
  private var retryAttempt = 0
  private var retryWorkItem: DispatchWorkItem?

  private var lastSentAt = Date.distantPast
  private var lastSentLocation: CLLocation?

  private var pendingStartCall: CAPPluginCall?
  private var permissionCall: CAPPluginCall?

  private let alwaysRequestedKey = "margot.location.always-requested.v2"

  // Separar autorização de monitorização permite manter o guia até fechar o alerta.
  @objc public func requestPermission(_ call: CAPPluginCall) {
    DispatchQueue.main.async { [weak self, call] in
      guard let self = self else {
        call.reject("Localização indisponível.")
        return
      }

      guard self.permissionCall == nil else {
        call.reject("Já existe um pedido de localização.")
        return
      }

      guard CLLocationManager.locationServicesEnabled() else {
        call.resolve(self.statusData())
        return
      }

      let always = call.getBool("always") == true
      let state = self.manager.authorizationStatus

      if always {
        guard state == .authorizedWhenInUse,
          !UserDefaults.standard.bool(forKey: self.alwaysRequestedKey)
        else {
          call.resolve(self.statusData())
          return
        }

        UserDefaults.standard.set(true, forKey: self.alwaysRequestedKey)
      } else if state != .notDetermined {
        call.resolve(self.statusData())
        return
      } else {
        // Depois de «Perguntar da próxima vez», o iOS volta a deixar pedir «Sempre».
        UserDefaults.standard.removeObject(forKey: self.alwaysRequestedKey)
      }

      self.permissionCall = call

      if always {
        self.manager.requestAlwaysAuthorization()
      } else {
        self.manager.requestWhenInUseAuthorization()
      }

      // O iOS pode não apresentar "Sempre" após "Permitir uma vez".
      // Só concluímos sem callback se a aplicação continuar ativa.
      DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak self, weak call] in
        guard let self = self,
          let call = call,
          self.permissionCall === call
        else {
          return
        }

        self.finishPermissionIfActive()
      }
    }
  }

  private func finishPermissionIfActive() {
    guard UIApplication.shared.applicationState == .active,
      let call = permissionCall
    else {
      return
    }

    permissionCall = nil
    call.resolve(statusData())
  }

  private let networkMonitor = NWPathMonitor()
  private let networkQueue = DispatchQueue(label: "com.margot.background-location.network")

  private lazy var session: URLSession = {
    let configuration = URLSessionConfiguration.default
    configuration.timeoutIntervalForRequest = 20
    configuration.timeoutIntervalForResource = 30

    /*
     * Se ficarmos sem rede, queremos que o pedido falhe e seja
     * repetido pela nossa própria lógica.
     */
    configuration.waitsForConnectivity = false
    configuration.requestCachePolicy = .reloadIgnoringLocalCacheData

    return URLSession(configuration: configuration, delegate: LocationUploadRedirectDelegate.shared, delegateQueue: nil)
  }()

  override public func load() {
    policy.restore()
    manager = CLLocationManager()
    manager.delegate = self
    manager.desiredAccuracy = kCLLocationAccuracyNearestTenMeters

    manager.distanceFilter = kCLDistanceFilterNone
    manager.activityType = .other
    manager.pausesLocationUpdatesAutomatically = false
    manager.showsBackgroundLocationIndicator = false
    manager.allowsBackgroundLocationUpdates = false

    presenceVisible = readVisibility()
    retryLocation = readPendingLocation()
    latestLocation = retryLocation ?? manager.location

    networkMonitor.pathUpdateHandler = { [weak self] path in
      guard path.status == .satisfied else { return }

      DispatchQueue.main.async {
        self?.retryWhenConnectivityReturns()
      }
    }

    networkMonitor.start(queue: networkQueue)

    NotificationCenter.default.addObserver(
      self,
      selector: #selector(applicationDidBecomeActive),
      name: UIApplication.didBecomeActiveNotification,
      object: nil
    )

    NotificationCenter.default.addObserver(
      self,
      selector: #selector(applicationDidEnterBackground),
      name: UIApplication.didEnterBackgroundNotification,
      object: nil
    )

    NotificationCenter.default.addObserver(
      self,
      selector: #selector(protectedDataBecameAvailable),
      name: UIApplication.protectedDataDidBecomeAvailableNotification,
      object: nil
    )

    NotificationCenter.default.addObserver(
      self, selector: #selector(powerStateDidChange),
      name: .NSProcessInfoPowerStateDidChange, object: nil
    )

    configureMonitoring()

    if !presenceVisible {
      queueHiddenPresence()
    } else if let retryLocation = retryLocation {
      queueLocation(retryLocation, force: true)
    }
  }

  deinit {
    NotificationCenter.default.removeObserver(self)
    networkMonitor.cancel()
    retryWorkItem?.cancel()
    session.invalidateAndCancel()
  }

  @objc public func configure(_ call: CAPPluginCall) {
    DispatchQueue.main.async { [weak self] in
      guard let self = self, let object = call.getObject("policy") else {
        call.reject("Política inválida."); return
      }
      var values = [String:Double]()
      for (key,value) in object {
        guard let n = value as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID() else {
          call.reject("Política inválida."); return
        }
        values[key] = n.doubleValue
      }
      guard self.policy.configure(values) else { call.reject("Política fora dos limites."); return }
      UserDefaults.standard.set(values, forKey:LocationPolicy.preferencesKey)
      call.resolve(self.statusData())
    }
  }

  @objc public func getLocation(_ call: CAPPluginCall) {
    DispatchQueue.main.async { [weak self] in
      guard let self = self, self.presenceVisible, self.standardRunning,
        let l = self.latestLocation, self.isUsableLocation(l,maxAge:10) else {
        call.resolve(["available":false]); return
      }
      call.resolve(["available":true,"timestamp":l.timestamp.timeIntervalSince1970*1000,
        "coords":["latitude":l.coordinate.latitude,"longitude":l.coordinate.longitude,
                  "accuracy":l.horizontalAccuracy]])
    }
  }

  @objc public func start(_ call: CAPPluginCall) {
    DispatchQueue.main.async { self.startOnMain(call) }
  }

  private func startOnMain(_ call: CAPPluginCall) {
    guard let token = validToken(call.getString("token")) else {
      call.reject("O token da localização é inválido.")
      return
    }

    let memberId = call.getString("memberId")?.trimmingCharacters(in:.whitespacesAndNewlines)
    let storedMember = UserDefaults.standard.string(forKey:memberKey)
    let accountChanged = memberId.map { !$0.isEmpty && storedMember != nil && storedMember != $0 } ?? false
    let tokenChanged = readToken() != token
    if tokenChanged || accountChanged {
      stopMonitoring(removeToken:false)
      policy = LocationPolicy(); policy.restore()
      latestLocation = nil; deletePendingLocation()
    }
    guard saveToken(token) else {
      call.reject("Não foi possível guardar a autorização da localização.")
      return
    }

    UserDefaults.standard.removeObject(forKey:suspendedKey)
    if tokenChanged || accountChanged { UserDefaults.standard.removeObject(forKey:memberKey) }
    if let memberId = memberId, !memberId.isEmpty { UserDefaults.standard.set(memberId,forKey:memberKey) }

    let visible = call.getBool("visible") ?? true
    setPresenceVisible(visible)

    guard CLLocationManager.locationServicesEnabled() else {
      if !presenceVisible {
        queueHiddenPresence()
      }

      call.resolve(statusData())
      return
    }

    switch manager.authorizationStatus {
    case .notDetermined:
      pendingStartCall?.reject("Foi iniciado um novo pedido de localização.")
      pendingStartCall = call
      manager.requestWhenInUseAuthorization()
      return

    case .authorizedWhenInUse:
      startForegroundLocationIfPossible()

      /*
       * Para continuar a atualizar a presença em segundo plano,
       * precisamos da autorização Always.
       */
      if call.getBool("requestAlways") == true {
        manager.requestAlwaysAuthorization()
      }

    case .authorizedAlways:
      configureMonitoring()

    case .denied, .restricted:
      stopMonitoring(removeToken: false)

    @unknown default:
      stopMonitoring(removeToken: false)
    }

    if call.getBool("requestPrecise") == true {
      requestPreciseLocationIfNeeded()
    }

    if presenceVisible {
      sendBestAvailableLocationOrRequest(allowBackground: false)
    } else {
      queueHiddenPresence()
    }

    call.resolve(statusData())
  }

  @objc public func stop(_ call: CAPPluginCall) {
    DispatchQueue.main.async { self.stopOnMain(call) }
  }

  private func stopOnMain(_ call: CAPPluginCall) {
    let token = readToken()
    setPresenceVisible(false)
    stopMonitoring(removeToken:true)
    // Send hide even if a location was in flight. Server capture ordering prevents resurrection.
    if let token = token {
      send(payload:["active":false,"visible":false,"app_state":currentAppStateName()],token:token)
    }
    call.resolve(statusData())
  }

  @objc public func status(_ call: CAPPluginCall) {
    DispatchQueue.main.async { self.statusOnMain(call) }
  }

  private func statusOnMain(_ call: CAPPluginCall) {
    call.resolve(statusData())
  }

  @objc public func setVisibility(_ call: CAPPluginCall) {
    DispatchQueue.main.async { self.setVisibilityOnMain(call) }
  }

  private func setVisibilityOnMain(_ call: CAPPluginCall) {
    let visible = call.getBool("visible") ?? true
    let wasVisible = presenceVisible
    let wasRunning = standardRunning
    setPresenceVisible(visible)

    guard readToken() != nil else {
      call.resolve(statusData())
      return
    }

    if visible {
      retryHidden = false
      hiddenSyncPending = false
      retryWorkItem?.cancel()
      retryWorkItem = nil
      configureMonitoring()

      /*
       * Repeated recovery calls must not override the stationary upload interval.
       */
      if !wasVisible || !wasRunning { sendBestAvailableLocationOrRequest(allowBackground:false) }
    } else {
      pendingLocation = nil
      retryLocation = nil
      retryHidden = true
      deletePendingLocation()

      /*
       * O utilizador tem de desaparecer imediatamente da descoberta.
       */
      stopLocationSensors()
      latestLocation = nil
      queueHiddenPresence()
    }

    call.resolve(statusData())
  }

  @objc public func openSettings(_ call: CAPPluginCall) {
    guard let url = URL(string: UIApplication.openSettingsURLString) else {
      call.reject("Não foi possível abrir as definições.")
      return
    }

    DispatchQueue.main.async {
      UIApplication.shared.open(url) { opened in
        call.resolve(["opened": opened])
      }
    }
  }

  @objc private func protectedDataBecameAvailable() {
    // The token is intentionally inaccessible before the first unlock after reboot.
    // Restore native collection immediately when the Keychain becomes available.
    configureMonitoring()
    if presenceVisible { sendBestAvailableLocationOrRequest(allowBackground: true) }
    else { queueHiddenPresence() }
  }

  @objc private func powerStateDidChange() {
    // Power notifications can arrive off the main queue.
    DispatchQueue.main.async { [weak self] in
      guard let self = self, !ProcessInfo.processInfo.isLowPowerModeEnabled else { return }
      self.resumeMonitoringIfStale()
      self.sendBestAvailableLocationOrRequest(allowBackground: true)
    }
  }

  private func resumeMonitoringIfStale() {
    // A local running flag cannot prove Core Location is still delivering fixes.
    // Restart only after a stale interval, while preserving wake monitoring.
    if standardRunning,
      latestLocation.map({ isUsableLocation($0, maxAge: 90) }) != true {
      manager.stopUpdatingLocation()
      standardRunning = false
    }
    configureMonitoring()
    MargotLocationPushProbe.shared.refreshIfNeeded()
  }

  @objc private func applicationDidBecomeActive() {
    cachedToken = nil // Re-read once per foreground, in case another owner changed the Keychain.
    stationaryMonitor.reset()
    policy.resetRestEvidence()
    finishPermissionIfActive()

    /*
     * Cancela no servidor a possibilidade de enviar a push de
     * pessoas próximas se ela ainda estiver na fila.
     */
    sendAppStateOnly(background: false)
    resumeMonitoringIfStale()

    if !presenceVisible {
      queueHiddenPresence()
      return
    }

    /*
     * Ao regressar à Margot não esperamos pelo próximo evento
     * do Core Location para atualizar a presença.
     */
    sendBestAvailableLocationOrRequest(allowBackground: false)
  }

  @objc private func applicationDidEnterBackground() {
    sendAppStateOnly(background: true)
    configureMonitoring()

    /*
     * Com Always e UIBackgroundModes/location, o Core Location
     * pode continuar a entregar callbacks fora do ecrã.
     */
    if presenceVisible {
      sendBestAvailableLocationOrRequest(allowBackground: true)
    }
  }

  public func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
    let shouldRequestAlways =
      manager.authorizationStatus == .authorizedWhenInUse
      && pendingStartCall?.getBool("requestAlways") == true

    configureMonitoring()

    if manager.authorizationStatus == .authorizedWhenInUse {
      startForegroundLocationIfPossible()
    }

    if manager.authorizationStatus != .notDetermined,
      let startCall = pendingStartCall
    {
      pendingStartCall = nil

      if presenceVisible {
        sendBestAvailableLocationOrRequest(allowBackground: false)
      } else {
        queueHiddenPresence()
      }

      startCall.resolve(statusData())
    }

    notifyListeners(
      "backgroundLocationAuthorizationChanged",
      data: statusData()
    )

    if shouldRequestAlways {
      /*
       * Compatibilidade com o método start antigo.
       * O novo fluxo usa requestPermission separadamente.
       */
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { [weak self] in
        guard let self = self,
          self.manager.authorizationStatus == .authorizedWhenInUse
        else {
          return
        }

        self.manager.requestAlwaysAuthorization()
      }
    }
  }

  public func locationManager(
    _ manager: CLLocationManager,
    didUpdateLocations locations: [CLLocation]
  ) {
    guard presenceVisible, !serverSuspended, readToken() != nil else { return }
    MargotLocationPushProbe.shared.refreshIfNeeded()
    let fresh = locations.sorted { $0.timestamp < $1.timestamp }.filter {
      let fix = LocationPolicy.fix($0)
      let now = LocationPolicy.wallNow
      return policy.observe(fix, now, LocationPolicy.elapsedNow)
    }
    guard let location = fresh.last else { return }
    for accepted in fresh {
      stationaryMonitor.observe(LocationPolicy.fix(accepted), location: accepted,
        background: UIApplication.shared.applicationState != .active)
    }
    latestLocation = location

    /*
     * Enquanto invisíveis nunca publicamos estas coordenadas.
     */
    if !presenceVisible {
      return
    }

    /*
     * O primeiro callback após uma falha de rede tenta reenviar
     * a localização mais recente.
     */
    if retryLocation != nil, !sending {
      retryLocation = newest(location, retryLocation)

      if let retryLocation = retryLocation {
        queueLocation(retryLocation, force: false)
      }

      return
    }

    considerSending(location)
  }

  public func locationManager(_ manager: CLLocationManager, didExitRegion region: CLRegion) {
    guard region.identifier == LocationPolicy.wakeRegionIdentifier else { return }
    // The member left the place where they were stationary: precise fixes again.
    stationaryMonitor.regionExited()
  }

  public func locationManager(_ manager: CLLocationManager, monitoringDidFailFor region: CLRegion?,
                              withError error: Error) {
    // Region monitoring is only a wake-up aid; standard updates and significant changes remain.
  }

  private func sendPresenceSample(_ sample: CLLocation) {
    presenceSample = sample
    latestLocation = newest(sample, latestLocation)
    attemptPresenceSample()
  }

  private func attemptPresenceSample() {
    presenceRetry?.cancel()
    presenceRetry = nil
    guard let sample = presenceSample, presenceVisible, !serverSuspended else { return }
    guard isUsableLocation(sample, maxAge: 90), stationaryMonitor.awaitingConfirmation else {
      presenceSample = nil
      return
    }
    if sending { return } // processPendingAfterSend retries.
    if policy.shouldSend(LocationPolicy.fix(sample), LocationPolicy.wallNow, LocationPolicy.elapsedNow,
                         force: true, resting: false) {
      presenceSample = nil
      performLocationSend(sample)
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
    resumeMonitoringIfStale()
    if let location, isUsableLocation(location, maxAge: 90) {
      queueLocation(location, force: true)
    } else {
      // No fresh fix yet: clear the server's "stationary" now; precise fixes follow.
      sendPresenceOnly(["mode": "moving"])
    }
  }

  private func sendPresenceOnly(_ presence: [String: Any]) {
    guard let token = readToken(), presenceVisible, !serverSuspended else { return }
    send(payload: ["presence_only": true, "presence": presence, "active": true, "visible": true,
                   "app_state": currentAppStateName()], token: token) { [weak self] reply, _ in
      DispatchQueue.main.async {
        guard let self else { return }
        if self.handleUnauthorized(reply.statusCode) { return }
        if reply.success && !reply.accepted && (presence["mode"] as? String) == "stationary" {
          self.stationaryMonitor.renewalRejected()
        }
      }
    }
  }

  public func locationManager(
    _ manager: CLLocationManager,
    didVisit visit: CLVisit
  ) {
    // A visit is a delayed event, not a current position.
    requestCurrentLocationIfPossible(allowBackground:true)
  }

  public func locationManager(
    _ manager: CLLocationManager,
    didFailWithError error: Error
  ) {
    let locationError = error as? CLError

    if locationError?.code == .denied {
      stopMonitoring(removeToken: false)
    }

    /*
     * locationUnknown é um erro transitório normal do Core Location.
     */
    if locationError?.code != .locationUnknown {
      notifyListeners(
        "backgroundLocationError",
        data: ["message": error.localizedDescription]
      )
    }
  }

  private func configureMonitoring() {
    guard manager != nil,
      !serverSuspended,
      readToken() != nil,
      presenceVisible,
      CLLocationManager.locationServicesEnabled()
    else {
      stopMonitoring(removeToken: false)
      return
    }

    switch manager.authorizationStatus {
    case .authorizedAlways:
      manager.allowsBackgroundLocationUpdates = true
      if !standardRunning {
        manager.startUpdatingLocation()
        standardRunning = true
        if CLLocationManager.significantLocationChangeMonitoringAvailable() {
          manager.startMonitoringSignificantLocationChanges()
        }
      }
      NotificationCenter.default.post(name:Notification.Name("MargotLocationPluginOwnsMonitoring"),object:nil)
      manager.startMonitoringVisits()
      monitoring = true

    case .authorizedWhenInUse:
      startForegroundLocationIfPossible()

    default:
      stopMonitoring(removeToken: false)
    }
  }

  private func requestPreciseLocationIfNeeded() {
    guard manager.accuracyAuthorization == .reducedAccuracy,
      manager.authorizationStatus == .authorizedAlways
        || manager.authorizationStatus == .authorizedWhenInUse
    else {
      return
    }

    manager.requestTemporaryFullAccuracyAuthorization(
      withPurposeKey: "MargotNearby"
    ) { [weak self] _ in
      DispatchQueue.main.async {
        self?.configureMonitoring()
        self?.sendBestAvailableLocationOrRequest(allowBackground: false)
      }
    }
  }

  private func startForegroundLocationIfPossible() {
    guard UIApplication.shared.applicationState == .active,
      manager.authorizationStatus == .authorizedWhenInUse, !serverSuspended,
      presenceVisible, readToken() != nil else {
      stopLocationSensors()
      return
    }
    manager.allowsBackgroundLocationUpdates = false
    manager.stopMonitoringSignificantLocationChanges()
    manager.stopMonitoringVisits()
    if !standardRunning { manager.startUpdatingLocation(); standardRunning = true }
    monitoring = false
    NotificationCenter.default.post(name:Notification.Name("MargotLocationPluginOwnsMonitoring"),object:nil)
  }

  private func stopLocationSensors() {
    presenceSample = nil
    presenceRetry?.cancel()
    presenceRetry = nil
    stationaryMonitor.reset()
    policy.resetRestEvidence()
    manager.stopUpdatingLocation()
    manager.stopMonitoringSignificantLocationChanges()
    manager.stopMonitoringVisits()
    manager.allowsBackgroundLocationUpdates = false
    standardRunning = false
    monitoring = false
    NotificationCenter.default.post(name:Notification.Name("MargotLocationPluginOwnsMonitoring"),object:nil)
  }

  private func requestCurrentLocationIfPossible(allowBackground: Bool) {
    guard presenceVisible, !serverSuspended, readToken() != nil else { return }

    if standardRunning { return }
    let state = UIApplication.shared.applicationState

    switch manager.authorizationStatus {
    case .authorizedAlways:
      if state == .active || allowBackground {
        manager.requestLocation()
      }

    case .authorizedWhenInUse:
      if state == .active {
        manager.requestLocation()
      }

    default:
      break
    }
  }

  private func sendBestAvailableLocationOrRequest(allowBackground: Bool) {
    guard presenceVisible, !serverSuspended, readToken() != nil else { return }

    if let retryLocation = retryLocation, isUsableLocation(retryLocation,maxAge:90) {
      queueLocation(newest(retryLocation,latestLocation), force:false)
      return
    }
    retryLocation = nil

    if let latestLocation = latestLocation,
      isUsableLocation(latestLocation, maxAge: 90)
    {
      queueLocation(latestLocation, force: true)
      return
    }

    if let managerLocation = manager.location,
      isUsableLocation(managerLocation, maxAge: 90)
    {
      latestLocation = managerLocation
      queueLocation(managerLocation, force: true)
      return
    }

    requestCurrentLocationIfPossible(allowBackground: allowBackground)
  }

  private func stopMonitoring(removeToken: Bool) {
    guard manager != nil else {
      if removeToken {
        deleteToken()
        deletePendingLocation()
      }

      return
    }

    sendGeneration &+= 1
    stopLocationSensors()
    latestLocation = nil
    policy = LocationPolicy(); policy.restore()
    monitoring = false
    sending = false
    pendingLocation = nil
    retryLocation = nil
    hiddenSyncPending = false
    retryHidden = false
    retryAttempt = 0

    retryWorkItem?.cancel()
    retryWorkItem = nil

    if removeToken {
      deleteToken()
      deletePendingLocation()
    }
  }

  private func considerSending(_ location: CLLocation) {
    guard readToken() != nil else {
      stopMonitoring(removeToken: false)
      return
    }

    guard presenceVisible else { return }
    // Stationary: the server keeps the presence; ordinary fixes are not uploaded (renewals are).
    guard !stationaryMonitor.isResting else { return }

    queueLocation(location, force:false)
  }

  private func queueLocation(_ location: CLLocation, force: Bool) {
    guard presenceVisible, !serverSuspended, readToken() != nil, isUsableLocation(location,maxAge:90) else { return }
    latestLocation = newest(location,latestLocation)
    guard let chosen = latestLocation,
      policy.shouldSend(LocationPolicy.fix(chosen), LocationPolicy.wallNow, LocationPolicy.elapsedNow,
                        force: force, resting: stationaryMonitor.isResting && !force)
    else { return }
    let location = chosen

    if sending {
      pendingLocation = newest(location, pendingLocation)
      savePendingLocation(pendingLocation ?? location)
      return
    }

    performLocationSend(location)
  }

  private func performLocationSend(_ location: CLLocation) {
    guard let token = readToken(), presenceVisible, !serverSuspended, !sending,
      policy.shouldSend(LocationPolicy.fix(location), LocationPolicy.wallNow, LocationPolicy.elapsedNow,
                        force: true, resting: false)
    else { return }
    policy.attempted(LocationPolicy.elapsedNow)

    /*
     * Guardamos antes de enviar para permitir repetir após
     * uma falha de rede ou suspensão da aplicação.
     */
    savePendingLocation(location)

    retryWorkItem?.cancel()
    retryWorkItem = nil
    sending = true
    let generation = sendGeneration

    let payload = locationPayload(location)
    let sentStationary = (payload["presence"] as? [String: Any])?["mode"] as? String == "stationary"
    send(payload: payload, token: token) {
      [weak self] reply, error in

      DispatchQueue.main.async {
        guard let self = self, self.sendGeneration == generation else { return }
        // A temporarily unreadable Keychain must not leave this session busy forever.
        self.sending = false
        guard self.readToken() == token else { return }
        if reply.accepted && sentStationary {
          self.stationaryMonitor.presenceAccepted(serverPresence: reply.presence,
            background: UIApplication.shared.applicationState != .active)
        }
        self.finishLocationSending(
          location,
          reply: reply,
          error: error
        )
      }
    }
  }

  private func queueHiddenPresence() {
    guard readToken() != nil else { return }

    pendingLocation = nil
    retryLocation = nil
    deletePendingLocation()

    /*
     * Se existe uma atualização visível em voo, o hide deve ser
     * enviado depois dela para não voltar a mostrar o utilizador.
     */
    if sending {
      hiddenSyncPending = true
      return
    }

    performHiddenSend()
  }

  private func performHiddenSend() {
    guard let token = readToken(), !sending else { return }

    retryWorkItem?.cancel()
    retryWorkItem = nil
    sending = true
    let generation = sendGeneration

    send(
      payload: [
        "active": true,
        "visible": false,
        "app_state": currentAppStateName(),
      ],
      token: token
    ) { [weak self] reply, error in
      DispatchQueue.main.async {
        guard let self = self, self.sendGeneration == generation else { return }
        self.sending = false
        guard self.readToken() == token else { return }
        self.finishHiddenSending(
          reply: reply,
          error: error
        )
      }
    }
  }

  private func finishLocationSending(
    _ location: CLLocation,
    reply: LocationUploadReply,
    error: Error?
  ) {
    let statusCode = reply.statusCode
    sending = false

    if handleUnauthorized(statusCode) {
      return
    }

    if reply.success && !reply.accepted {
      if reply.reason == "authorization_revoked" {
        _ = handleUnauthorized(401)
        return
      }
      policy.discarded(LocationPolicy.fix(location),LocationPolicy.elapsedNow)
      retryLocation = nil
      retryAttempt = 0
      deletePendingLocation()
      notifyListeners("backgroundLocationRejected", data:["reason":reply.reason ?? "not_accepted"])
      if reply.reason == "collection_disabled" {
        UserDefaults.standard.set(true,forKey:suspendedKey)
        MargotLocationPushProbe.shared.sync(visible:false,token:nil)
        retryWorkItem?.cancel()
        retryWorkItem = nil
        pendingLocation = nil
        stopLocationSensors()
        return
      }
      processPendingAfterSend()
      return
    }

    policy.completed(LocationPolicy.fix(location),LocationPolicy.elapsedNow,success:reply.accepted)
    if reply.accepted {
      lastSentAt = Date()
      lastSentLocation = location
      latestLocation = newest(location,latestLocation)
      retryLocation = nil
      retryAttempt = 0
      deletePendingLocation()

      notifyListeners(
        "backgroundLocationUpdated",
        data: locationPayload(location)
      )
    } else if presenceVisible {
      retryLocation = newest(location, retryLocation)
      savePendingLocation(retryLocation ?? location)
      scheduleRetry()
      notifySendError(statusCode: statusCode, error: error)
    }

    processPendingAfterSend()
  }

  private func finishHiddenSending(reply: LocationUploadReply, error: Error?) {
    let statusCode = reply.statusCode
    sending = false

    if handleUnauthorized(statusCode) {
      return
    }

    if reply.accepted {
      retryHidden = false
      retryAttempt = 0
    } else if !presenceVisible {
      retryHidden = true
      scheduleRetry()
      notifySendError(statusCode: statusCode, error: error)
    }

    processPendingAfterSend()
  }

  private func processPendingAfterSend() {
    if hiddenSyncPending {
      hiddenSyncPending = false

      if !presenceVisible {
        queueHiddenPresence()
        return
      }
    }

    guard presenceVisible else {
      pendingLocation = nil
      retryLocation = nil
      deletePendingLocation()
      return
    }

    if presenceSample != nil {
      attemptPresenceSample()
      return
    }

    if let pendingLocation = pendingLocation {
      self.pendingLocation = nil

      if retryLocation == nil {
        considerSending(pendingLocation)
      } else {
        retryLocation = newest(pendingLocation, retryLocation)
      }
    }
  }

  private func handleUnauthorized(_ statusCode: Int?) -> Bool {
    guard statusCode == 401 else { return false }

    stopMonitoring(removeToken: true)

    notifyListeners(
      "backgroundLocationTokenExpired",
      data: ["expired": true]
    )

    return true
  }

  private func notifySendError(statusCode: Int?, error: Error?) {
    if let statusCode = statusCode {
      notifyListeners(
        "backgroundLocationError",
        data: [
          "message": "O servidor recusou a localização.",
          "status_code": statusCode,
        ]
      )
    } else if let error = error {
      notifyListeners(
        "backgroundLocationError",
        data: ["message": error.localizedDescription]
      )
    }
  }

  private func scheduleRetry() {
    guard retryHidden || retryLocation != nil,
      retryWorkItem == nil
    else {
      return
    }

    let delayIndex = min(retryAttempt, retryDelays.count - 1)
    let delay = max(retryDelays[delayIndex],policy.retryDelay(LocationPolicy.elapsedNow)/1000)

    retryAttempt = min(retryAttempt + 1, retryDelays.count)

    let workItem = DispatchWorkItem { [weak self] in
      guard let self = self else { return }

      self.retryWorkItem = nil

      if self.sending {
        self.scheduleRetry()
        return
      }

      if !self.presenceVisible {
        if self.retryHidden || self.readToken() != nil {
          self.performHiddenSend()
        }

        return
      }

      self.retryHidden = false

      if let location = self.retryLocation, self.isUsableLocation(location,maxAge:90) {
        self.performLocationSend(self.newest(location,self.latestLocation))
      } else {
        self.retryLocation = nil
        self.deletePendingLocation()
        self.requestCurrentLocationIfPossible(allowBackground:true)
      }
    }

    retryWorkItem = workItem

    DispatchQueue.main.asyncAfter(
      deadline: .now() + delay,
      execute: workItem
    )
  }

  /*
   * Quando a rede regressa, tenta reenviar a presença sem ser
   * necessário voltar a abrir a Margot.
   */
  private func retryWhenConnectivityReturns() {
    guard readToken() != nil else { return }

    retryWorkItem?.cancel()
    retryWorkItem = nil
    retryAttempt = 0

    if sending {
      if !presenceVisible {
        hiddenSyncPending = true
      }

      return
    }

    if !presenceVisible {
      retryHidden = true
      performHiddenSend()
      return
    }

    retryHidden = false

    if let retryLocation = retryLocation {
      queueLocation(newest(retryLocation,latestLocation),force:false)
      scheduleRetry()
      return
    }

    sendBestAvailableLocationOrRequest(allowBackground: true)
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
    return LocationPolicy.usable(LocationPolicy.fix(location),LocationPolicy.wallNow)
      && -location.timestamp.timeIntervalSinceNow <= maxAge
  }

  private func locationPayload(_ location: CLLocation) -> [String: Any] {
    return [
      "latitude": location.coordinate.latitude,
      "longitude": location.coordinate.longitude,
      "accuracy": location.horizontalAccuracy,
      "timestamp": location.timestamp.timeIntervalSince1970 * 1000,
      "location_policy_version": 1,
      "active": true,
      "visible": true,
      "app_state": currentAppStateName(),
      "presence": stationaryMonitor.presencePayload,
    ]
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

  private func readPendingLocation() -> CLLocation? {
    guard let payload = UserDefaults.standard.dictionary(
      forKey: pendingLocationKey
    ),
      let latitude = payload["latitude"] as? Double,
      let longitude = payload["longitude"] as? Double,
      let accuracy = payload["accuracy"] as? Double,
      let timestamp = payload["timestamp"] as? Double,
      abs(Date(timeIntervalSince1970: timestamp).timeIntervalSinceNow) <= 90
    else {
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
      timestamp: Date(timeIntervalSince1970: timestamp)
    )
  }

  private func deletePendingLocation() {
    UserDefaults.standard.removeObject(forKey: pendingLocationKey)
  }

  private func setPresenceVisible(_ visible: Bool) {
    presenceVisible = visible
    UserDefaults.standard.set(visible, forKey: visibilityKey)
    MargotLocationPushProbe.shared.sync(visible: visible, token: readToken())
  }

  private func readVisibility() -> Bool {
    guard UserDefaults.standard.object(forKey: visibilityKey) != nil else {
      return true
    }

    return UserDefaults.standard.bool(forKey: visibilityKey)
  }

  private func currentAppStateName() -> String {
    return UIApplication.shared.applicationState == .active
      ? "foreground"
      : "background"
  }

  private func sendAppStateOnly(background: Bool) {
    guard let token = readToken() else { return }

    send(
      payload: [
        "state_only": true,
        "app_state": background ? "background" : "foreground",
        "device": deviceStatus(),
      ],
      token: token
    )
  }

  /*
   * Quando o Core Location acorda a Margot em background,
   * damos tempo ao POST para terminar antes da suspensão.
   */
  private func send(
    payload: [String: Any],
    token: String,
    completion: ((LocationUploadReply, Error?) -> Void)? = nil
  ) {
    var authenticatedPayload = payload
    authenticatedPayload["token"] = token

    var backgroundTask = UIBackgroundTaskIdentifier.invalid
    var uploadTask: URLSessionDataTask?

    if UIApplication.shared.applicationState != .active {
      backgroundTask = UIApplication.shared.beginBackgroundTask(
        withName: "MargotLocationUpload"
      ) {
        uploadTask?.cancel()
        if backgroundTask != .invalid {
          UIApplication.shared.endBackgroundTask(backgroundTask)
          backgroundTask = .invalid
        }
      }
    }

    func finishBackgroundTask() {
      DispatchQueue.main.async {
        guard backgroundTask != .invalid else { return }
        UIApplication.shared.endBackgroundTask(backgroundTask)
        backgroundTask = .invalid
      }
    }

    guard let body = try? JSONSerialization.data(
      withJSONObject: authenticatedPayload
    ) else {
      finishBackgroundTask()
      completion?(LocationUploadReply(data:nil,statusCode:nil,error:nil), nil)
      return
    }

    var request = URLRequest(url: endpoint)
    request.httpMethod = "POST"
    request.httpBody = body
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")

    uploadTask = session.dataTask(with: request) { data, response, error in
      let statusCode = (response as? HTTPURLResponse)?.statusCode

      finishBackgroundTask()
      completion?(LocationUploadReply(data:data,statusCode:statusCode,error:error), error)
    }
    uploadTask?.resume()
  }

  /// Diagnostics only (no coordinates or tokens): why a member may stop appearing.
  private func deviceStatus() -> [String: Any] {
    let info = Bundle.main.infoDictionary
    var machine = utsname()
    uname(&machine)
    let model = withUnsafeBytes(of: &machine.machine) { raw in
      String(decoding: raw.prefix { $0 != 0 }, as: UTF8.self)
    }
    let refresh: String
    switch UIApplication.shared.backgroundRefreshStatus {
    case .available: refresh = "available"
    case .denied: refresh = "denied"
    case .restricted: refresh = "restricted"
    @unknown default: refresh = "unknown"
    }
    let authorization = manager?.authorizationStatus ?? .notDetermined
    return [
      "platform": "ios",
      "app_version": info?["CFBundleShortVersionString"] as? String ?? "",
      "app_build": info?["CFBundleVersion"] as? String ?? "",
      "os_version": "ios-" + UIDevice.current.systemVersion,
      "manufacturer": "Apple",
      "model": model,
      "permission": authorizationName(authorization),
      "background_permission": authorization == .authorizedAlways,
      "precise": manager?.accuracyAuthorization == .fullAccuracy,
      "power_save": ProcessInfo.processInfo.isLowPowerModeEnabled,
      "background_refresh": refresh,
      "service_running": standardRunning,
      "start_requested": presenceVisible && readToken() != nil,
    ]
  }

  private func statusData() -> [String: Any] {
    let authorization = manager?.authorizationStatus ?? .notDetermined

    return [
      "success": true,
      "policy_version": LocationPolicy.version,
      "diagnostics": policy.diagnostics,
      "native_location_running": standardRunning,
      "stationary_acquisition": stationaryMonitor.isResting,
      "presence": stationaryMonitor.presencePayload,
      "presence_renewals": stationaryMonitor.renewals,
      "presence_transitions": stationaryMonitor.transitions,
      "active": monitoring,
      "visible": presenceVisible,
      "collection_suspended": serverSuspended,
      "permission_flow_version": 2,
      "services_enabled": CLLocationManager.locationServicesEnabled(),
      "always_requested": UserDefaults.standard.bool(
        forKey: alwaysRequestedKey
      ),
      "permission": authorizationName(authorization),
      "authorization": authorizationName(authorization),
      "background_enabled": monitoring && authorization == .authorizedAlways,
      "precise": manager?.accuracyAuthorization == .fullAccuracy,
      "token_stored": readToken() != nil,
      "member_id": UserDefaults.standard.string(forKey:memberKey) as Any? ?? NSNull(),
      "requires_settings": authorization == .authorizedWhenInUse
        || authorization == .denied
        || authorization == .restricted,
    ]
  }

  private func authorizationName(_ status: CLAuthorizationStatus) -> String {
    switch status {
    case .notDetermined:
      return "not_determined"
    case .restricted:
      return "restricted"
    case .denied:
      return "denied"
    case .authorizedWhenInUse:
      return "when_in_use"
    case .authorizedAlways:
      return "always"
    @unknown default:
      return "unknown"
    }
  }

  private func validToken(_ value: String?) -> String? {
    let token = value?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""

    return token.range(
      of: "^[A-Fa-f0-9]{64}$",
      options: .regularExpression
    ) == nil ? nil : token
  }

  private func keychainQuery() -> [String: Any] {
    return [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: keychainService,
      kSecAttrAccount as String: keychainAccount,
    ]
  }

  private func saveToken(_ token: String) -> Bool {
    let attributes: [String:Any] = [
      kSecValueData as String: Data(token.utf8),
      kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    ]
    let query = keychainQuery()
    let status = SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
    if status == errSecSuccess { cachedToken = token; return true }
    guard status == errSecItemNotFound else { return false }
    guard SecItemAdd(query.merging(attributes) { _, new in new } as CFDictionary, nil) == errSecSuccess else { return false }
    cachedToken = token
    return true
  }

  private func readToken() -> String? {
    if let cachedToken = cachedToken { return cachedToken }
    var query = keychainQuery()

    query[kSecReturnData as String] = true
    query[kSecMatchLimit as String] = kSecMatchLimitOne

    var result: CFTypeRef?

    guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
      let data = result as? Data
    else {
      return nil
    }

    let token = String(data: data, encoding: .utf8)
    cachedToken = token
    return token
  }

  private func deleteToken() {
    cachedToken = nil
    UserDefaults.standard.removeObject(forKey:suspendedKey)
    UserDefaults.standard.removeObject(forKey:memberKey)
    MargotLocationPushProbe.shared.sync(visible: false, token: nil)
    SecItemDelete(keychainQuery() as CFDictionary)
  }
}
