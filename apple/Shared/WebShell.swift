// Akashwani native shell — shared by the iPhone/iPad and Mac apps.
// It hosts the Akashwani web app (served by the backend) in a WKWebView and fills in what a browser
// would normally provide: camera/mic permission, JS dialogs, file pickers, downloads and notifications.
import WebKit
import UserNotifications
#if os(macOS)
import AppKit
#else
import UIKit
#endif

/// Where the Akashwani backend lives. Saved per device; changeable from the app.
enum ServerConfig {
  private static let key = "serverURL"
  #if os(macOS)
  static let suggested = "http://localhost:4000"
  #else
  static let suggested = ""
  #endif

  static var url: URL? { normalize(UserDefaults.standard.string(forKey: key) ?? suggested) }
  static var text: String { UserDefaults.standard.string(forKey: key) ?? suggested }

  @discardableResult static func save(_ s: String) -> URL? {
    guard let u = normalize(s) else { return nil }
    UserDefaults.standard.set(u.absoluteString, forKey: key)
    return u
  }

  /// "my-name.ngrok-free.app" → https://my-name.ngrok-free.app, "localhost:4000" → http://localhost:4000
  static func normalize(_ s: String) -> URL? {
    var t = s.trimmingCharacters(in: .whitespacesAndNewlines)
    if t.isEmpty { return nil }
    if !t.contains("://") { t = (t.hasPrefix("localhost") || t.hasPrefix("127.") ? "http://" : "https://") + t }
    guard let u = URL(string: t), let scheme = u.scheme?.lowercased(), ["http", "https"].contains(scheme), u.host != nil else { return nil }
    return u
  }
}

/// What the shell needs from the platform window (alerts, sheets, asking for the server address).
@MainActor protocol ShellHost: AnyObject {
  func askForServer(message: String?)
  func showAlert(_ message: String, completion: @escaping () -> Void)
  func showConfirm(_ message: String, completion: @escaping (Bool) -> Void)
  func showPrompt(_ message: String, defaultText: String?, completion: @escaping (String?) -> Void)
  func downloaded(_ file: URL)
}

@MainActor final class WebShell: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler, WKDownloadDelegate, UNUserNotificationCenterDelegate {
  let webView: WKWebView
  weak var host: ShellHost?
  private var downloads: [ObjectIdentifier: URL] = [:]

  // Makes the web app's `new Notification(...)` show native notifications, and lets it talk to the app.
  private static let bridgeJS = """
  (() => {
    const post = (m) => window.webkit.messageHandlers.akashwani.postMessage(m);
    class AppNotification {
      constructor(title, o = {}) { post({ type: 'notify', title: String(title), body: String(o.body || ''), tag: String(o.tag || '') }); this.onclick = null; }
      close() {}
      static requestPermission(cb) { post({ type: 'notifyPermission' }); cb && cb('granted'); return Promise.resolve('granted'); }
    }
    AppNotification.permission = 'granted';
    window.Notification = AppNotification;
    window.akashwaniApp = { changeServer: () => post({ type: 'changeServer' }) };

    // Remember the login: once a sign-in from the form succeeds (a new token appears), hand it to the Keychain.
    document.addEventListener('submit', () => {
      const em = document.getElementById('aEmail'), pw = document.getElementById('aPass');
      if (!em?.value || !pw?.value) return;
      const email = em.value.trim(), password = pw.value, before = localStorage.getItem('token');
      let n = 0; const iv = setInterval(() => {
        const t = localStorage.getItem('token');
        if (t && t !== before) { clearInterval(iv); post({ type: 'saveCredentials', email, password }); }
        else if (++n > 240) clearInterval(iv); // 2 min, enough for a 2-step code
      }, 500);
    }, true);
    // …and fill the sign-in form with the saved login (only if it's empty).
    window.akashwaniFill = (email, password) => {
      const em = document.getElementById('aEmail'), pw = document.getElementById('aPass');
      if (!em || !pw || em.value || pw.value) return;
      em.value = email; pw.value = password;
      [em, pw].forEach(el => el.dispatchEvent(new Event('input', { bubbles: true })));
    };
  })();
  """

  override init() {
    let cfg = WKWebViewConfiguration()
    cfg.websiteDataStore = .default() // keeps the sign-in between launches
    cfg.mediaTypesRequiringUserActionForPlayback = [] // ringtone + call audio play without a tap
    cfg.preferences.isElementFullscreenEnabled = true // ⛶ fit-to-window for shared screens
    cfg.applicationNameForUserAgent = "AkashwaniApp/1.0"
    #if os(iOS)
    cfg.allowsInlineMediaPlayback = true
    #endif
    cfg.userContentController.addUserScript(WKUserScript(source: Self.bridgeJS, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    webView = WKWebView(frame: .zero, configuration: cfg)
    super.init()
    cfg.userContentController.add(WeakMessageHandler(self), name: "akashwani")
    webView.navigationDelegate = self
    webView.uiDelegate = self
    webView.isInspectable = true // Safari → Develop menu, for debugging
    UNUserNotificationCenter.current().delegate = self
  }

  func load() {
    guard let url = ServerConfig.url else { host?.askForServer(message: nil); return }
    var req = URLRequest(url: url)
    req.setValue("1", forHTTPHeaderField: "ngrok-skip-browser-warning")
    webView.load(req)
  }

  func reload() { if webView.url == nil { load() } else { webView.reload() } }

  // MARK: navigation
  func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
    if action.shouldPerformDownload { return .download }
    guard let url = action.request.url else { return .cancel }
    // links to other sites open in the real browser; the app stays on the Akashwani server
    if action.targetFrame?.isMainFrame != false, isExternal(url) { openExternally(url); return .cancel }
    return .allow
  }

  func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse) async -> WKNavigationResponsePolicy {
    response.canShowMIMEType ? .allow : .download
  }

  func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { download.delegate = self }
  func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) { download.delegate = self }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    guard let saved = Credentials.load(server: serverKey),
          let args = try? JSONSerialization.data(withJSONObject: [saved.email, saved.password]),
          let json = String(data: args, encoding: .utf8) else { return }
    webView.evaluateJavaScript("window.akashwaniFill && akashwaniFill(...\(json))")
  }

  /// Saved logins are per server, e.g. "localhost:4000" or "my-name.ngrok-free.app".
  private var serverKey: String {
    guard let u = ServerConfig.url, let host = u.host else { return "" }
    return u.port.map { "\(host):\($0)" } ?? host
  }

  func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { loadFailed(error) }
  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { loadFailed(error) }

  private func loadFailed(_ error: Error) {
    let e = error as NSError
    if e.domain == NSURLErrorDomain && e.code == NSURLErrorCancelled { return }
    if e.domain == "WebKitErrorDomain" && e.code == 102 { return } // "frame load interrupted" = became a download
    host?.askForServer(message: "Can't reach \(ServerConfig.text).\n\(e.localizedDescription)\n\nIs the Akashwani server running?")
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { reload() }

  private func isExternal(_ url: URL) -> Bool {
    guard let scheme = url.scheme?.lowercased() else { return false }
    if scheme == "about" || scheme == "blob" || scheme == "data" { return false }
    if scheme != "http" && scheme != "https" { return true } // mailto:, tel:, …
    return url.host != ServerConfig.url?.host || url.port != ServerConfig.url?.port
  }

  private func openExternally(_ url: URL) {
    #if os(macOS)
    NSWorkspace.shared.open(url)
    #else
    UIApplication.shared.open(url)
    #endif
  }

  // MARK: target=_blank / window.open
  func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
    guard let url = action.request.url else { return nil }
    if !isExternal(url) { webView.startDownload(using: action.request) { $0.delegate = self } } // files sent in chat
    else { openExternally(url) }
    return nil
  }

  // MARK: camera / microphone — allowed for the Akashwani server only
  func webView(_ webView: WKWebView, decideMediaCapturePermissionsFor origin: WKSecurityOrigin, initiatedBy frame: WKFrameInfo, type: WKMediaCaptureType) async -> WKPermissionDecision {
    origin.host == ServerConfig.url?.host ? .grant : .deny
  }

  // MARK: alert / confirm / prompt (WKWebView ignores these unless the app shows them)
  func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo) async {
    await withCheckedContinuation { c in host?.showAlert(message) { c.resume() } ?? c.resume() }
  }
  func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo) async -> Bool {
    await withCheckedContinuation { c in host?.showConfirm(message) { c.resume(returning: $0) } ?? c.resume(returning: false) }
  }
  func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo) async -> String? {
    await withCheckedContinuation { c in host?.showPrompt(prompt, defaultText: defaultText) { c.resume(returning: $0) } ?? c.resume(returning: nil) }
  }

  #if os(macOS)
  // <input type=file> (iOS shows its own picker)
  func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo) async -> [URL]? {
    let panel = NSOpenPanel()
    panel.allowsMultipleSelection = parameters.allowsMultipleSelection
    panel.canChooseDirectories = parameters.allowsDirectories
    panel.canChooseFiles = true
    return await panel.begin() == .OK ? panel.urls : nil
  }
  #endif

  // MARK: downloads (Mac: Downloads folder; iPhone: share sheet)
  func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String) async -> URL? {
    #if os(macOS)
    let dir = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask)[0]
    #else
    let dir = FileManager.default.temporaryDirectory
    #endif
    let name = (suggestedFilename as NSString).lastPathComponent
    let base = (name as NSString).deletingPathExtension, ext = (name as NSString).pathExtension
    var dest = dir.appendingPathComponent(name), n = 1
    while FileManager.default.fileExists(atPath: dest.path) {
      n += 1; dest = dir.appendingPathComponent(ext.isEmpty ? "\(base) (\(n))" : "\(base) (\(n)).\(ext)")
    }
    downloads[ObjectIdentifier(download)] = dest
    return dest
  }
  func downloadDidFinish(_ download: WKDownload) {
    if let file = downloads.removeValue(forKey: ObjectIdentifier(download)) { host?.downloaded(file) }
  }
  func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
    downloads.removeValue(forKey: ObjectIdentifier(download))
    host?.showAlert("Download failed: \(error.localizedDescription)") {}
  }

  // MARK: messages from the web app
  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    guard let m = message.body as? [String: Any], let type = m["type"] as? String else { return }
    switch type {
    case "notify": notify(title: m["title"] as? String ?? "Akashwani", body: m["body"] as? String ?? "", tag: m["tag"] as? String ?? "")
    case "notifyPermission": Self.requestNotificationPermission()
    case "changeServer": host?.askForServer(message: nil)
    case "saveCredentials":
      if let email = m["email"] as? String, let password = m["password"] as? String, !serverKey.isEmpty {
        Credentials.save(email: email, password: password, server: serverKey)
      }
    default: break
    }
  }

  static func requestNotificationPermission() {
    UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { _, _ in }
  }

  private func notify(title: String, body: String, tag: String) {
    let c = UNMutableNotificationContent()
    c.title = title; c.body = body; c.sound = .default
    let id = tag.isEmpty ? UUID().uuidString : tag // same tag replaces the previous one (e.g. "call")
    UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: id, content: c, trigger: nil))
  }

  nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
    [.banner, .sound]
  }
}

/// WKUserContentController keeps its handlers alive; this avoids a retain cycle with the shell.
final class WeakMessageHandler: NSObject, WKScriptMessageHandler {
  weak var target: WKScriptMessageHandler?
  init(_ target: WKScriptMessageHandler) { self.target = target }
  func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) { target?.userContentController(c, didReceive: m) }
}
