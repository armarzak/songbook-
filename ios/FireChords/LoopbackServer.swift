import Foundation
import Network

final class LoopbackServer {
    private let queue = DispatchQueue(label: "FireChords.assets")
    private var listener: NWListener?
    private var clients: [UUID: NWConnection] = [:]
    private let root: URL
    init(root: URL) { self.root = root }
    func start(completion: @escaping (Result<Void, Error>) -> Void) {
        queue.async {
            do {
                let p = NWParameters.tcp
                p.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: 47641)
                p.allowLocalEndpointReuse = false
                let l = try NWListener(using: p); self.listener = l
                var reported = false
                l.stateUpdateHandler = { state in
                    switch state {
                    case .ready: if !reported { reported = true; completion(.success(())) }
                    case .failed(let error): if !reported { reported = true; completion(.failure(error)) }
                    default: break
                    }
                }
                l.newConnectionHandler = { c in
                    guard self.clients.count < 16 else { c.cancel(); return }
                    let id = UUID(); self.clients[id] = c; c.start(queue: self.queue)
                    self.queue.asyncAfter(deadline: .now()+15) { self.finish(id) }
                    self.read(id, buffer: Data())
                }
                l.start(queue: self.queue)
            } catch { completion(.failure(error)) }
        }
    }
    private func finish(_ id: UUID) { clients.removeValue(forKey: id)?.cancel() }
    private func read(_ id: UUID, buffer: Data) {
        guard let c = clients[id] else { return }
        c.receive(minimumIncompleteLength: 1, maximumLength: 4096) { data, _, ended, error in
            guard self.clients[id] != nil else { return }
            var bytes = buffer; if let data { bytes.append(data) }
            guard bytes.count <= 8192, error == nil else { self.finish(id); return }
            if bytes.range(of: Data("\r\n\r\n".utf8)) != nil { self.respond(id, request: bytes) }
            else if ended { self.finish(id) } else { self.read(id, buffer: bytes) }
        }
    }
    private func respond(_ id: UUID, request: Data) {
        guard let c = clients[id], let text = String(data: request, encoding: .utf8) else { finish(id); return }
        let lines = text.components(separatedBy: "\r\n"), first = (lines.first ?? "").split(separator: " ")
        guard first.count == 3, ["GET","HEAD"].contains(String(first[0])), first[2] == "HTTP/1.1" else { simple(id, code: "400 Bad Request"); return }
        var headers: [String:String] = [:]
        for line in lines.dropFirst() where !line.isEmpty {
            guard let colon = line.firstIndex(of: ":") else { simple(id, code: "400 Bad Request"); return }
            let key = line[..<colon].lowercased()
            guard headers[key] == nil else { simple(id, code: "400 Bad Request"); return }
            headers[key] = line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces)
        }
        guard headers["host"] == "127.0.0.1:47641", headers["transfer-encoding"] == nil,
              headers["content-length"] == nil || headers["content-length"] == "0" else { simple(id, code: "400 Bad Request"); return }
        do {
            let file = try LocalAssets.resolve(String(first[1]), root: root)
            let values = try file.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
            guard values.isRegularFile == true, let size = values.fileSize, size <= 100_000_000 else { throw PartyFailure.invalid("Not a file") }
            var start = 0, end = size-1, partial = false
            if let range = headers["range"] {
                guard range.hasPrefix("bytes="), !range.contains(",") else { simple(id, code: "416 Range Not Satisfiable"); return }
                let parts = range.dropFirst(6).split(separator: "-", omittingEmptySubsequences: false)
                guard parts.count == 2, let from = Int(parts[0]), from >= 0, from < size else { simple(id, code: "416 Range Not Satisfiable"); return }
                start = from
                if !parts[1].isEmpty { guard let to = Int(parts[1]), to >= start else { simple(id, code: "416 Range Not Satisfiable"); return }; end = min(to,size-1) }
                partial = true
            }
            let length = max(0,end-start+1)
            var header = "HTTP/1.1 \(partial ? "206 Partial Content" : "200 OK")\r\nContent-Type: \(LocalAssets.mime(file.pathExtension))\r\nContent-Length: \(length)\r\nConnection: close\r\nAccept-Ranges: bytes\r\nCache-Control: no-cache\r\nX-Content-Type-Options: nosniff\r\n"
            if partial { header += "Content-Range: bytes \(start)-\(end)/\(size)\r\n" }
            header += "\r\n"
            let handle = try FileHandle(forReadingFrom: file); try handle.seek(toOffset: UInt64(start))
            c.send(content: Data(header.utf8), completion: .contentProcessed { error in
                if error != nil || first[0] == "HEAD" { try? handle.close(); self.finish(id) }
                else { self.stream(id, handle: handle, remaining: length) }
            })
        } catch { simple(id, code: "404 Not Found") }
    }
    private func stream(_ id: UUID, handle: FileHandle, remaining: Int) {
        guard let c = clients[id], remaining > 0 else { try? handle.close(); finish(id); return }
        do {
            let chunk = try handle.read(upToCount: min(65536,remaining)) ?? Data()
            guard !chunk.isEmpty else { try? handle.close(); finish(id); return }
            c.send(content: chunk, completion: .contentProcessed { error in
                if error != nil { try? handle.close(); self.finish(id) }
                else { self.stream(id, handle: handle, remaining: remaining-chunk.count) }
            })
        } catch { try? handle.close(); finish(id) }
    }
    private func simple(_ id: UUID, code: String) {
        guard let c = clients[id] else { return }
        c.send(content: Data("HTTP/1.1 \(code)\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".utf8), completion: .contentProcessed { _ in self.finish(id) })
    }
}
