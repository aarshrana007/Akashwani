// Akashwani for iPhone / iPad — a full-screen web view around the Akashwani web app.
import UIKit
import WebKit

@main final class AppDelegate: UIResponder, UIApplicationDelegate {
  func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
    WebShell.requestNotificationPermission()
    return true
  }
  func application(_ application: UIApplication, configurationForConnecting session: UISceneSession, options: UIScene.ConnectionOptions) -> UISceneConfiguration {
    let c = UISceneConfiguration(name: nil, sessionRole: session.role)
    c.delegateClass = SceneDelegate.self
    return c
  }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?
  func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
    guard let scene = scene as? UIWindowScene else { return }
    let w = UIWindow(windowScene: scene)
    w.rootViewController = WebViewController()
    w.makeKeyAndVisible()
    window = w
  }
}

@MainActor final class WebViewController: UIViewController, ShellHost {
  private let shell = WebShell()
  private var started = false
  private static let navy = UIColor(red: 0x0f / 255, green: 0x3b / 255, blue: 0x66 / 255, alpha: 1)

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = Self.navy // behind the status bar, matches the app's top bar
    let web = shell.webView
    web.isOpaque = false
    web.backgroundColor = Self.navy
    web.scrollView.contentInsetAdjustmentBehavior = .never // the web app handles the home-indicator inset itself
    web.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(web)
    NSLayoutConstraint.activate([
      web.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
      web.bottomAnchor.constraint(equalTo: view.bottomAnchor),
      web.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      web.trailingAnchor.constraint(equalTo: view.trailingAnchor),
    ])
    shell.host = self
  }

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    if !started { started = true; shell.load() } // alerts need the view on screen
  }

  override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

  // MARK: ShellHost
  func askForServer(message: String?) {
    let a = UIAlertController(title: message == nil ? "Akashwani server" : "Can't connect",
                              message: (message.map { $0 + "\n\n" } ?? "") + "Enter your Akashwani server address, e.g. your-name.ngrok-free.app (calls need https).",
                              preferredStyle: .alert)
    a.addTextField { f in
      f.text = ServerConfig.text; f.placeholder = "your-name.ngrok-free.app"
      f.keyboardType = .URL; f.autocapitalizationType = .none; f.autocorrectionType = .no; f.clearButtonMode = .whileEditing
    }
    a.addAction(UIAlertAction(title: "Connect", style: .default) { [weak self, weak a] _ in
      let text = a?.textFields?.first?.text ?? ""
      guard let self else { return }
      if ServerConfig.save(text) == nil { self.askForServer(message: "\"\(text)\" isn't a valid address."); return }
      self.shell.load()
    })
    if ServerConfig.url != nil && message == nil { a.addAction(UIAlertAction(title: "Cancel", style: .cancel)) }
    presentOnTop(a)
  }

  func showAlert(_ message: String, completion: @escaping () -> Void) {
    let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
    a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completion() })
    presentOnTop(a)
  }
  func showConfirm(_ message: String, completion: @escaping (Bool) -> Void) {
    let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
    a.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completion(false) })
    a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completion(true) })
    presentOnTop(a)
  }
  func showPrompt(_ message: String, defaultText: String?, completion: @escaping (String?) -> Void) {
    let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
    a.addTextField { $0.text = defaultText }
    a.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completion(nil) })
    a.addAction(UIAlertAction(title: "OK", style: .default) { [weak a] _ in completion(a?.textFields?.first?.text ?? "") })
    presentOnTop(a)
  }
  func downloaded(_ file: URL) {
    let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
    sheet.popoverPresentationController?.sourceView = view
    sheet.popoverPresentationController?.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 0, height: 0)
    presentOnTop(sheet)
  }

  /// Presents on top of whatever is showing (an alert may already be up).
  private func presentOnTop(_ vc: UIViewController) {
    var top: UIViewController = self
    while let p = top.presentedViewController { top = p }
    top.present(vc, animated: true)
  }
}
