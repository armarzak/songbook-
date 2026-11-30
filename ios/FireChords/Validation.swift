import Foundation

enum PartyFailure: Error, LocalizedError {
    case invalid(String)
    var errorDescription: String? { if case .invalid(let s) = self { return s }; return nil }
}
struct Invite: Codable {
    let app: String
    let version: Int
    let id: String
    let key: String
    func validatedKey() throws -> Data {
        guard app == "FireChordsNativeParty", version == 1, UUID(uuidString: id) != nil,
              key.count == 64, key.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) }) else { throw PartyFailure.invalid("Некорректное приглашение") }
        return Data(stride(from: 0, to: 64, by: 2).map { offset in
            let start = key.index(key.startIndex, offsetBy: offset)
            return UInt8(key[start..<key.index(start, offsetBy: 2)], radix: 16)!
        })
    }
}
enum Wire {
    static let maxBytes = 160_000
    static let maxCharacters = 40_000
    static func payload(_ string: String) throws -> Data {
        guard string.utf16.count <= maxCharacters, let data = string.data(using: .utf8), data.count <= maxBytes else { throw PartyFailure.invalid("Сообщение слишком большое") }
        _ = try JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed])
        return data
    }
    static func frame(_ string: String) throws -> Data {
        let data = try payload(string)
        var length = UInt32(data.count).bigEndian
        return withUnsafeBytes(of: &length) { Data($0) } + data
    }
    static func length(_ data: Data) throws -> Int {
        guard data.count == 4 else { throw PartyFailure.invalid("Некорректный заголовок сообщения") }
        let n = data.reduce(UInt32(0)) { ($0 << 8) | UInt32($1) }
        guard n > 0, n <= maxBytes else { throw PartyFailure.invalid("Недопустимая длина сообщения") }
        return Int(n)
    }
}
enum LocalAssets {
    static func trusted(_ url: URL?) -> Bool {
        guard let u = url else { return false }
        return u.scheme == "http" && u.host == "127.0.0.1" && u.port == 47641 && u.user == nil && u.password == nil
    }
    static func resolve(_ target: String, root: URL) throws -> URL {
        guard !target.contains("#"), target.hasPrefix("/"), !target.hasPrefix("//"),
              let path = target.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false).first.map(String.init)?.removingPercentEncoding,
              !path.contains("\\"), !path.contains("\0"), !path.contains("%"),
              !path.split(separator: "/", omittingEmptySubsequences: false).contains(where: { $0 == ".." || $0 == "." || $0.hasPrefix(".") }) else { throw PartyFailure.invalid("Unsafe asset path") }
        let file = root.appendingPathComponent(path == "/" ? "index.html" : String(path.dropFirst())).standardizedFileURL.resolvingSymlinksInPath()
        guard file.path.hasPrefix(root.standardizedFileURL.resolvingSymlinksInPath().path + "/") else { throw PartyFailure.invalid("Unsafe asset path") }
        return file
    }
    static func mime(_ ext: String) -> String {
        ["html":"text/html; charset=utf-8", "js":"text/javascript; charset=utf-8", "css":"text/css; charset=utf-8", "json":"application/json", "wasm":"application/wasm", "png":"image/png", "jpg":"image/jpeg", "jpeg":"image/jpeg", "svg":"image/svg+xml", "mp3":"audio/mpeg", "m4a":"audio/mp4", "wav":"audio/wav", "woff":"font/woff", "woff2":"font/woff2", "ttf":"font/ttf", "sf2":"application/octet-stream", "webmanifest":"application/manifest+json"][ext.lowercased()] ?? "application/octet-stream"
    }
}
