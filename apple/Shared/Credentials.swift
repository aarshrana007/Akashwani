// Remembers the Akashwani login (per server) in the Keychain so the sign-in form fills itself.
import Foundation
import Security

enum Credentials {
  private static func query(_ server: String) -> [String: Any] {
    [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "Akashwani: \(server)"]
  }

  static func save(email: String, password: String, server: String) {
    SecItemDelete(query(server) as CFDictionary) // one saved login per server
    var add = query(server)
    add[kSecAttrAccount as String] = email
    add[kSecAttrLabel as String] = "Akashwani (\(server))"
    add[kSecValueData as String] = Data(password.utf8)
    add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
    SecItemAdd(add as CFDictionary, nil)
  }

  static func load(server: String) -> (email: String, password: String)? {
    var q = query(server)
    q[kSecReturnAttributes as String] = true
    q[kSecReturnData as String] = true
    q[kSecMatchLimit as String] = kSecMatchLimitOne
    var out: CFTypeRef?
    guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let item = out as? [String: Any],
          let email = item[kSecAttrAccount as String] as? String, let data = item[kSecValueData as String] as? Data,
          let password = String(data: data, encoding: .utf8) else { return nil }
    return (email, password)
  }
}
