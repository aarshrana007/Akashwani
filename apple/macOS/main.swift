// Akashwani for Mac — a window around the Akashwani web app.
// Closing the window keeps the app running (Dock icon) so incoming calls still ring; ⌘Q quits.
import AppKit
import WebKit

@MainActor final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, ShellHost {
  private var window: NSWindow!
  private let shell = WebShell()

  func applicationDidFinishLaunching(_ note: Notification) {
    NSApp.mainMenu = buildMenu()
    window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1200, height: 800), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
    window.title = "Akashwani"
    window.minSize = NSSize(width: 380, height: 560)
    window.contentView = shell.webView
    window.delegate = self
    window.center()
    window.setFrameAutosaveName("AkashwaniMain")
    window.makeKeyAndOrderFront(nil)
    shell.host = self
    WebShell.requestNotificationPermission()
    NSApp.activate()
    shell.load()
  }

  func applicationShouldHandleReopen(_ app: NSApplication, hasVisibleWindows: Bool) -> Bool { showWindow(); return true }
  func windowShouldClose(_ sender: NSWindow) -> Bool { sender.orderOut(nil); return false }
  @objc func showWindow() { window.makeKeyAndOrderFront(nil); NSApp.activate() }
  @objc func reload() { shell.reload() }
  @objc func changeServer() { askForServer(message: nil) }

  // MARK: ShellHost
  func askForServer(message: String?) {
    showWindow()
    let a = NSAlert()
    a.messageText = message == nil ? "Akashwani server address" : "Can't connect"
    a.informativeText = (message.map { $0 + "\n\n" } ?? "") + "Enter the address of your Akashwani server, e.g. http://localhost:4000 or your-name.ngrok-free.app"
    let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 320, height: 24))
    field.stringValue = ServerConfig.text
    field.placeholderString = ServerConfig.suggested
    a.accessoryView = field
    a.addButton(withTitle: "Connect")
    a.addButton(withTitle: message == nil ? "Cancel" : "Quit")
    a.window.initialFirstResponder = field
    a.beginSheetModal(for: window) { [weak self] r in
      guard let self else { return }
      if r != .alertFirstButtonReturn { if message != nil { NSApp.terminate(nil) }; return }
      if ServerConfig.save(field.stringValue) == nil { return self.askForServer(message: "\"\(field.stringValue)\" isn't a valid address.") }
      self.shell.load()
    }
  }

  func showAlert(_ message: String, completion: @escaping () -> Void) {
    let a = NSAlert(); a.messageText = message
    a.beginSheetModal(for: window) { _ in completion() }
  }
  func showConfirm(_ message: String, completion: @escaping (Bool) -> Void) {
    let a = NSAlert(); a.messageText = message; a.addButton(withTitle: "OK"); a.addButton(withTitle: "Cancel")
    a.beginSheetModal(for: window) { completion($0 == .alertFirstButtonReturn) }
  }
  func showPrompt(_ message: String, defaultText: String?, completion: @escaping (String?) -> Void) {
    let a = NSAlert(); a.messageText = message; a.addButton(withTitle: "OK"); a.addButton(withTitle: "Cancel")
    let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 280, height: 24)); field.stringValue = defaultText ?? ""; a.accessoryView = field
    a.beginSheetModal(for: window) { completion($0 == .alertFirstButtonReturn ? field.stringValue : nil) }
  }
  func downloaded(_ file: URL) { NSWorkspace.shared.activateFileViewerSelecting([file]) }

  // MARK: menu (Edit menu is what makes ⌘C / ⌘V / ⌘A work in text fields)
  private func buildMenu() -> NSMenu {
    let main = NSMenu()
    func sub(_ title: String, _ items: [NSMenuItem]) { let i = NSMenuItem(); let m = NSMenu(title: title); items.forEach(m.addItem); i.submenu = m; main.addItem(i) }
    func item(_ t: String, _ s: Selector?, _ k: String = "", _ mods: NSEvent.ModifierFlags = .command) -> NSMenuItem { let i = NSMenuItem(title: t, action: s, keyEquivalent: k); i.keyEquivalentModifierMask = mods; return i }
    sub("Akashwani", [item("About Akashwani", #selector(NSApplication.orderFrontStandardAboutPanel(_:))), .separator(),
                      item("Server Address…", #selector(changeServer), ","), .separator(),
                      item("Hide Akashwani", #selector(NSApplication.hide(_:)), "h"), item("Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]),
                      item("Show All", #selector(NSApplication.unhideAllApplications(_:))), .separator(),
                      item("Quit Akashwani", #selector(NSApplication.terminate(_:)), "q")])
    sub("Edit", [item("Undo", Selector(("undo:")), "z"), item("Redo", Selector(("redo:")), "z", [.command, .shift]), .separator(),
                 item("Cut", #selector(NSText.cut(_:)), "x"), item("Copy", #selector(NSText.copy(_:)), "c"), item("Paste", #selector(NSText.paste(_:)), "v"),
                 item("Select All", #selector(NSText.selectAll(_:)), "a")])
    sub("View", [item("Reload", #selector(reload), "r"), .separator(), item("Enter Full Screen", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control])])
    sub("Window", [item("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"), item("Zoom", #selector(NSWindow.performZoom(_:))), .separator(),
                   item("Akashwani", #selector(showWindow), "1")])
    return main
  }
}

MainActor.assumeIsolated {
  let app = NSApplication.shared
  let delegate = AppDelegate()
  app.delegate = delegate
  app.setActivationPolicy(.regular)
  app.run()
}
