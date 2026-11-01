// Renders backend/web/icon.svg into the iOS asset catalog icon and the Mac .icns.  Run: swift apple/make-icons.swift
import AppKit
let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
let svg = root.appendingPathComponent("../backend/web/icon.svg").standardized
guard let image = NSImage(contentsOf: svg) else { fatalError("cannot read \(svg.path)") }
func png(_ size: Int, to url: URL) {
  let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: size, pixelsHigh: size, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
  NSGraphicsContext.saveGraphicsState(); NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
  let r = NSRect(x: 0, y: 0, width: size, height: size)
  NSColor(red: 0x0f/255, green: 0x3b/255, blue: 0x66/255, alpha: 1).setFill(); r.fill() // full-bleed square; the OS rounds the corners
  image.draw(in: r)
  NSGraphicsContext.restoreGraphicsState()
  try! rep.representation(using: .png, properties: [:])!.write(to: url)
}
let ios = root.appendingPathComponent("iOS/Assets.xcassets/AppIcon.appiconset")
png(1024, to: ios.appendingPathComponent("AppIcon-1024.png"))
try! #"{"images":[{"filename":"AppIcon-1024.png","idiom":"universal","platform":"ios","size":"1024x1024"}],"info":{"author":"xcode","version":1}}"#.write(to: ios.appendingPathComponent("Contents.json"), atomically: true, encoding: .utf8)
try! #"{"info":{"author":"xcode","version":1}}"#.write(to: root.appendingPathComponent("iOS/Assets.xcassets/Contents.json"), atomically: true, encoding: .utf8)
let set = FileManager.default.temporaryDirectory.appendingPathComponent("AppIcon.iconset")
try? FileManager.default.removeItem(at: set); try! FileManager.default.createDirectory(at: set, withIntermediateDirectories: true)
for s in [16, 32, 128, 256, 512] { png(s, to: set.appendingPathComponent("icon_\(s)x\(s).png")); png(s * 2, to: set.appendingPathComponent("icon_\(s)x\(s)@2x.png")) }
let p = Process(); p.executableURL = URL(fileURLWithPath: "/usr/bin/iconutil")
p.arguments = ["-c", "icns", set.path, "-o", root.appendingPathComponent("macOS/AppIcon.icns").path]
try! p.run(); p.waitUntilExit()
print("icons written")
