import Foundation
import Network
import Darwin

@main
struct NativeChecks {
    static func main() {
        do { try run() } catch { fputs("FAIL: \(error.localizedDescription)\n", stderr); exit(1) }
    }
    static func run() throws {
        setbuf(stdout, nil)
        let root = URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent("fc-path-"+UUID().uuidString)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: root) }
        let resolved = try LocalAssets.resolve("/index.html?v=1", root: root); assert(resolved == root.appendingPathComponent("index.html"))
        for path in ["/../secret","/%2e%2e/secret","/%252e%252e/secret","//etc/passwd","/x%00.js","/a\\b","/.git/config","https://evil/"] {
            do { _ = try LocalAssets.resolve(path, root: root); fatalError("Accepted unsafe path") } catch {}
        }
        let symlink = root.appendingPathComponent("escape")
        try FileManager.default.createSymbolicLink(at: symlink, withDestinationURL: URL(fileURLWithPath: "/etc"))
        do { _ = try LocalAssets.resolve("/escape/passwd", root: root); fatalError("Accepted symlink escape") } catch {}
        assert(LocalAssets.trusted(URL(string: "http://127.0.0.1:47641/")))
        for u in ["https://127.0.0.1:47641/","http://localhost:47641/","http://127.0.0.1:123/","https://example.com/"] { assert(!LocalAssets.trusted(URL(string: u))) }
        let frame = try Wire.frame("{\"x\":\"🎸\"}")
        let frameLength = try Wire.length(frame.prefix(4)); assert(frameLength == frame.count-4)
        for header in [Data([0,0,0,0]),Data([0,2,113,1]),Data([255,255,255,255]),Data([0])] {
            do { _ = try Wire.length(header); fatalError("Accepted invalid frame") } catch {}
        }
        do { _ = try Wire.frame(String(repeating:"x",count:40001)); fatalError("Accepted oversize") } catch {}
        do { _ = try Wire.frame("not JSON"); fatalError("Accepted invalid JSON") } catch {}
        let invite = Invite(app:"FireChordsNativeParty",version:1,id:UUID().uuidString,key:String(repeating:"ab",count:32))
        let inviteKey = try invite.validatedKey(); assert(inviteKey.count == 32)
        print("PASS path traversal/symlinks, trusted origin, length framing, UTF-8/JSON/message bounds, invite validation")
        try handshake(matching: true)
        try handshake(matching: false)
    }
    static func handshake(matching: Bool) throws {
        let q = DispatchQueue(label:"fc.tls-test"), sem = DispatchSemaphore(value:0)
        let serverKey = Data(repeating:0x42,count:32), clientKey = Data(repeating:matching ? 0x42 : 0x24,count:32)
        let p = PartyTransport.parameters(key:serverKey); p.requiredLocalEndpoint = .hostPort(host:"127.0.0.1",port:.any)
        let listener = try NWListener(using:p)
        var client: NWConnection?, incoming: NWConnection?, finished = false, clientReady = false, received = false, failure = false
        func finish() { if !finished { finished = true; sem.signal() } }
        listener.newConnectionHandler = { c in incoming = c; c.stateUpdateHandler = { state in print("server matching=\(matching): \(state)"); if case .ready = state { c.send(content:try! Wire.frame("{\"ok\":true}"),completion:.contentProcessed{ _ in }) } }; c.start(queue:q) }
        listener.stateUpdateHandler = { state in
            if case .ready = state {
                guard let port = listener.port else { failure=true;finish();return }
                let c = NWConnection(host:"127.0.0.1",port:port,using:PartyTransport.parameters(key:clientKey)); client=c
                c.stateUpdateHandler = { state in
                    print("client matching=\(matching): \(state)")
                    switch state {
                    case .ready:
                        clientReady=true
                        if !matching { finish();return }
                        c.receive(minimumIncompleteLength:4,maximumLength:4){ header,_,_,error in
                            guard error == nil,let header,let n=try? Wire.length(header) else { failure=true;finish();return }
                            c.receive(minimumIncompleteLength:n,maximumLength:n){ data,_,_,error in received=error == nil && data == Data("{\"ok\":true}".utf8);finish() }
                        }
                    case .waiting(let error):
                        if !matching, (error as NSError).code == -9820 { failure=true;finish() }
                    case .failed: failure=true;finish()
                    default:break
                    }
                };c.start(queue:q)
            }
            if case .failed = state { failure=true;finish() }
        }
        listener.start(queue:q)
        let timedOut = sem.wait(timeout:.now()+20) == .timedOut
        q.sync { client?.cancel();incoming?.cancel();listener.cancel() }
        if matching { guard !timedOut,clientReady,received,!failure else { throw PartyFailure.invalid("Same-PSK TLS handshake failed") };print("PASS real Network TLS same PSK: authenticated framed JSON round-trip") }
        else { guard !clientReady, failure, !timedOut else { throw PartyFailure.invalid("Wrong-PSK authentication test failed/timed out") };print("PASS real Network TLS wrong PSK rejected before ready") }
    }
}
