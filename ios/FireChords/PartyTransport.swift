import Foundation
import Network
import Security

final class PartyTransport {
    static let identity = "FireChordsNativeParty-v1"
    static func parameters(key: Data) -> NWParameters {
        let tls = NWProtocolTLS.Options()
        let secret = key.withUnsafeBytes { DispatchData(bytes: $0) }
        let identity = Data(Self.identity.utf8).withUnsafeBytes { DispatchData(bytes: $0) }
        sec_protocol_options_add_pre_shared_key(tls.securityProtocolOptions, secret as __DispatchData, identity as __DispatchData)
        sec_protocol_options_set_tls_pre_shared_key_identity_hint(tls.securityProtocolOptions, identity as __DispatchData)
        sec_protocol_options_set_min_tls_protocol_version(tls.securityProtocolOptions, .TLSv12)
        sec_protocol_options_set_max_tls_protocol_version(tls.securityProtocolOptions, .TLSv12)
        sec_protocol_options_append_tls_ciphersuite(tls.securityProtocolOptions, tls_ciphersuite_t(rawValue: 0x00A8)!)
        let tcp = NWProtocolTCP.Options(); tcp.connectionTimeout = 12
        let p = NWParameters(tls: tls, tcp: tcp); p.includePeerToPeer = true
        return p
    }
    var activeChanged: (Bool) -> Void = { _ in }
    private func setActive(_ active: Bool) { DispatchQueue.main.async { self.activeChanged(active) } }
    private let queue = DispatchQueue(label: "FireChords.party")
    private var generation = UUID()
    private var listener: NWListener?
    private var browser: NWBrowser?
    private var timeout: DispatchWorkItem?
    private final class Peer {
        let connection: NWConnection
        var opened = false
        var pendingBytes = 0
        init(_ c: NWConnection) { connection = c }
    }
    private var peers: [String: Peer] = [:]
    var event: ([String: Any], @escaping () -> Void) -> Void = { _, done in done() }
    private func emit(_ e: [String: Any], done: @escaping () -> Void = {}) {
        let token = generation
        DispatchQueue.main.async { guard self.queue.sync(execute: { self.generation == token }) else { done(); return }; self.event(e, done) }
    }
    func request(_ op: String, payload: [String: Any], completion: @escaping (Result<[String: Any], Error>) -> Void) {
        queue.async {
            do {
                switch op {
                case "host":
                    self.stopInternal()
                    var bytes = [UInt8](repeating: 0, count: 32)
                    guard SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) == errSecSuccess else { throw PartyFailure.invalid("Не удалось создать ключ") }
                    let invite = Invite(app: "FireChordsNativeParty", version: 1, id: UUID().uuidString, key: bytes.map { String(format: "%02x", $0) }.joined())
                    let l = try NWListener(using: Self.parameters(key: Data(bytes)))
                    self.listener = l; let token = self.generation
                    l.service = NWListener.Service(name: invite.id, type: "_fcparty._tcp")
                    l.newConnectionHandler = { [weak self = self] c in
                        guard let self, self.generation == token, self.peers.count < 8 else { c.cancel(); return }
                        self.attach(c, token: token)
                    }
                    l.stateUpdateHandler = { [weak self = self] state in
                        guard let self, self.generation == token else { return }
                        if case .ready = state { self.emit(["type":"status", "message":"Сессия готова. Покажите приглашение соседнему iPhone."]) }
                        if case .failed(let error) = state { self.stopInternal(); self.emit(["type":"stopped", "message":error.localizedDescription]) }
                    }
                    l.start(queue: self.queue); self.setActive(true)
                    completion(.success(["invite":try JSONSerialization.jsonObject(with: JSONEncoder().encode(invite))]))
                case "join":
                    guard let obj = payload["invite"], JSONSerialization.isValidJSONObject(obj) else { throw PartyFailure.invalid("Нет приглашения") }
                    let invite = try JSONDecoder().decode(Invite.self, from: JSONSerialization.data(withJSONObject: obj))
                    let key = try invite.validatedKey()
                    self.stopInternal(); let token = self.generation
                    let b = NWBrowser(for: .bonjour(type: "_fcparty._tcp", domain: nil), using: Self.parameters(key: key))
                    self.browser = b
                    b.browseResultsChangedHandler = { [weak self = self] results, _ in
                        guard let self, self.generation == token, self.browser != nil else { return }
                        guard let match = results.first(where: { if case .service(let name, _, _, _) = $0.endpoint { return name == invite.id }; return false }) else { return }
                        self.browser?.cancel(); self.browser = nil; self.timeout?.cancel()
                        self.attach(NWConnection(to: match.endpoint, using: Self.parameters(key: key)), token: token)
                    }
                    b.stateUpdateHandler = { [weak self = self] state in
                        guard let self, self.generation == token else { return }
                        if case .failed(let error) = state { self.stopInternal(); self.emit(["type":"stopped", "message":error.localizedDescription]) }
                    }
                    let timeout = DispatchWorkItem { [weak self = self] in
                        guard let self, self.generation == token, self.browser != nil else { return }
                        self.stopInternal(); self.emit(["type":"stopped", "message":"Ведущий не найден за 30 секунд. Проверьте локальную сеть и близость устройств."])
                    }
                    self.timeout = timeout; self.queue.asyncAfter(deadline: .now()+30, execute: timeout)
                    b.start(queue: self.queue); self.setActive(true); completion(.success([:]))
                case "send":
                    guard let id = payload["peerId"] as? String, let data = payload["data"] as? String,
                          let p = self.peers[id], p.opened else { throw PartyFailure.invalid("Участник не подключён") }
                    let frame = try Wire.frame(data)
                    guard p.pendingBytes + frame.count <= 640_016 else { throw PartyFailure.invalid("Очередь отправки переполнена") }
                    p.pendingBytes += frame.count; let token = self.generation
                    p.connection.send(content: frame, completion: .contentProcessed { [weak self = self, weak p] error in
                        guard let self, let p, self.generation == token else { completion(.failure(PartyFailure.invalid("Отправка отменена"))); return }
                        p.pendingBytes = max(0, p.pendingBytes-frame.count)
                        if let error { self.close(id, error: error.localizedDescription); completion(.failure(error)) }
                        else { completion(.success([:])) }
                    })
                case "stop": self.stopInternal(); completion(.success([:]))
                default: throw PartyFailure.invalid("Неизвестная команда")
                }
            } catch { completion(.failure(error)) }
        }
    }
    func stopForBackground() { queue.async { self.stopInternal(); self.emit(["type":"stopped", "message":"Party остановлен при уходе в фон. Создайте новое приглашение."]) } }
    private func stopInternal() {
        setActive(false)
        generation = UUID(); timeout?.cancel(); timeout = nil
        browser?.cancel(); browser = nil; listener?.cancel(); listener = nil
        let old = peers; peers.removeAll()
        for (id,p) in old { p.connection.cancel(); if p.opened { emit(["type":"peer-close", "peerId":id]) } }
    }
    private func close(_ id: String, error: String? = nil) {
        guard let peer = peers.removeValue(forKey: id) else { return }; peer.connection.cancel()
        if let error { emit(["type":"error", "message":error]) }
        if peer.opened { emit(["type":"peer-close", "peerId":id]) }
        if listener == nil && browser == nil && peers.isEmpty { setActive(false); emit(["type":"stopped", "message":error ?? "Связь завершена. Подключитесь по новому приглашению."]) }
    }
    private func attach(_ c: NWConnection, token: UUID) {
        guard peers.count < 8 else { c.cancel(); return }
        let id = UUID().uuidString, peer = Peer(c); peers[id] = peer
        c.stateUpdateHandler = { [weak self = self, weak peer] state in
            guard let self, let peer, self.generation == token, self.peers[id] === peer else { return }
            switch state {
            case .ready:
                if !peer.opened { peer.opened = true; self.emit(["type":"peer-open", "peerId":id]); self.receive(id, count: 4, header: true, token: token) }
            case .failed(let error): self.close(id, error: "TLS/соединение: " + error.localizedDescription)
            case .waiting(let error):
                if peer.opened || (error as NSError).code == -9820 { self.close(id, error: "Соединение недоступно: " + error.localizedDescription) }
                else { self.emit(["type":"status", "message":"Ожидаем прямую связь с устройством…"]) }
            case .cancelled: self.close(id)
            default: break
            }
        }
        c.start(queue: queue)
        queue.asyncAfter(deadline: .now()+15) { [weak self = self, weak peer] in
            guard let self, let peer, self.generation == token, self.peers[id] === peer, !peer.opened else { return }
            self.close(id, error: "Истекло время TLS-подключения")
        }
    }
    private func receive(_ id: String, count: Int, header: Bool, token: UUID) {
        guard let p = peers[id] else { return }
        p.connection.receive(minimumIncompleteLength: count, maximumLength: count) { [weak self = self, weak p] data, _, ended, error in
            guard let self, let p, self.generation == token, self.peers[id] === p else { return }
            do {
                if let error { throw error }
                guard let data, data.count == count else { throw PartyFailure.invalid(ended ? "Участник отключился" : "Оборванное сообщение") }
                if header { self.receive(id, count: try Wire.length(data), header: false, token: token) }
                else {
                    guard let string = String(data: data, encoding: .utf8) else { throw PartyFailure.invalid("Некорректный UTF-8") }
                    _ = try Wire.payload(string)
                    self.emit(["type":"message", "peerId":id, "data":string]) { self.queue.async {
                        guard self.generation == token, self.peers[id] === p else { return }
                        if ended { self.close(id) } else { self.receive(id, count: 4, header: true, token: token) }
                    } }
                }
            } catch { self.close(id, error: error.localizedDescription) }
        }
    }
}
